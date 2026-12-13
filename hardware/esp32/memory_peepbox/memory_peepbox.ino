// Memory Peepbox — ESP32 display driver
// CrowPanel ESP32 Display-4.2(E) inch, SKU: DIE07300S
// Uses CrowPanel's EPD library (software SPI, GPIO 7 = screen power).

#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include "EPD.h"

// ── CONFIG ────────────────────────────────────────────────────────────────────

// WIFI_SSID, WIFI_PASSWORD and SERVER_BASE live in secrets.h, which git ignores.
// On a new machine, copy secrets.example.h to secrets.h and fill it in.
#include "secrets.h"

// ── CONSTANTS ─────────────────────────────────────────────────────────────────

static const int  BIN_SIZE         = EPD_W * EPD_H / 8;  // 15000 bytes per frame
static const long POLL_INTERVAL_MS = 5000;

// Flipbook: up to 6 frames, played forward then back (1-6-1) like the web version.
// Each step is a partial refresh; a full refresh every CLEAN_EVERY steps clears the
// faint ghosting partial refreshes leave. After PLAY_MS the box rests on frame 1,
// so the panel isn't refreshing all day.
static const int           MAX_FRAMES  = 6;
static const uint8_t       PING_PONG[] = {0, 1, 2, 3, 4, 5, 4, 3, 2, 1};
static const unsigned long FRAME_MS    = 300;              // target; the panel may be slower
static const unsigned long PLAY_MS     = 3UL * 60 * 1000;  // loop for 3 minutes per memory
static const int           CLEAN_EVERY = 40;

// ── STATE ─────────────────────────────────────────────────────────────────────

static long    lastSeenId = -1;
static uint8_t frameBuf[MAX_FRAMES][BIN_SIZE];  // 90 KB
static int     frameCount = 0;

static bool          playing          = false;
static unsigned long playStart        = 0;
static unsigned long lastFrameAt      = 0;
static unsigned long lastPollAt       = 0;
static int           seqPos           = 0;
static int           stepsSinceClean  = 0;
static int           timedSteps       = 0;

// ── HELPERS ───────────────────────────────────────────────────────────────────

bool fetchStatus(long& outId, int& outFrames) {
  HTTPClient http;
  http.begin(String(SERVER_BASE) + "/api/status");
  http.setTimeout(4000);
  int code = http.GET();
  if (code != 200) {
    Serial.printf("[status] HTTP %d\n", code);
    http.end();
    return false;
  }

  StaticJsonDocument<64> doc;
  DeserializationError err = deserializeJson(doc, http.getString());
  http.end();
  if (err || doc["id"].isNull()) return false;

  outId = doc["id"].as<long>();
  outFrames = doc["frames"] | 1;   // no "frames": a single still image
  return true;
}

// Read `count` frames (count x 15000 bytes) from `path` into frameBuf.
bool fetchFrames(const char* path, int count) {
  HTTPClient http;
  http.begin(String(SERVER_BASE) + path);
  http.setTimeout(10000);
  int code = http.GET();
  if (code != 200) {
    Serial.printf("[image] HTTP %d for %s\n", code, path);
    http.end();
    return false;
  }

  const int expected = count * BIN_SIZE;
  uint8_t* dest = &frameBuf[0][0];
  WiFiClient* stream = http.getStreamPtr();
  int received = 0;
  unsigned long deadline = millis() + 15000;
  while (received < expected && millis() < deadline) {
    int ready = stream->available();
    if (ready > 0) {
      received += stream->readBytes(dest + received, min(ready, expected - received));
    } else {
      delay(1);
    }
  }
  http.end();

  if (received != expected) {
    Serial.printf("[image] Expected %d bytes, got %d\n", expected, received);
    return false;
  }
  return true;
}

// Full (fast) refresh. Also stores the image as the "previous" frame that the
// next partial refresh compares against.
void showFull(const uint8_t* img) {
  EPD_Init_Fast(Fast_Seconds_1_5s);
  EPD_WriteRAM(0x26, img);
  EPD_Display_Fast(img);
}

// Partial refresh: only pixels that differ from the previous frame are driven,
// with no black-white flash.
void showPart(const uint8_t* img) {
  EPD_Display_Part_Full(img);
  EPD_WriteRAM(0x26, img);
}

void startMemory(int frames) {
  frameCount = frames;
  showFull(frameBuf[0]);
  seqPos = 0;
  stepsSinceClean = 0;
  timedSteps = 0;
  if (frameCount > 1) {
    playing = true;
    playStart = lastFrameAt = millis();
    Serial.printf("[display] Playing %d frames\n", frameCount);
  } else {
    playing = false;
    EPD_Sleep();
  }
}

void stepFlipbook() {
  seqPos = (seqPos + 1) % (int)sizeof(PING_PONG);
  const uint8_t frame = PING_PONG[seqPos] % frameCount;

  unsigned long t0 = millis();
  bool clean = ++stepsSinceClean >= CLEAN_EVERY;
  if (clean) {
    showFull(frameBuf[frame]);
    stepsSinceClean = 0;
  } else {
    showPart(frameBuf[frame]);
  }
  if (timedSteps < 12 || clean) {   // report how fast the panel really goes
    Serial.printf("[display] frame %d, %s refresh %lu ms\n", frame + 1, clean ? "full" : "partial", millis() - t0);
    timedSteps++;
  }
}

void restOnFirstFrame() {
  playing = false;
  showFull(frameBuf[0]);
  EPD_Sleep();
  Serial.println("[display] Resting on frame 1.");
}

// ── SETUP / LOOP ──────────────────────────────────────────────────────────────

const char* wifiStatusName(wl_status_t s) {
  switch (s) {
    case WL_IDLE_STATUS:     return "idle";
    case WL_NO_SSID_AVAIL:   return "network not found (name wrong, or not on 2.4 GHz)";
    case WL_CONNECT_FAILED:  return "connect failed (password wrong?)";
    case WL_CONNECTION_LOST: return "connection lost";
    case WL_DISCONNECTED:    return "disconnected (still trying, or password wrong)";
    case WL_CONNECTED:       return "connected";
    default:                 return "unknown";
  }
}

// Say whether the configured network is visible, and on what channel and signal.
// The ESP32 only sees 2.4 GHz networks.
void reportTargetNetwork() {
  int n = WiFi.scanNetworks();
  bool found = false;
  for (int i = 0; i < n; i++) {
    if (WiFi.SSID(i) == WIFI_SSID) {
      found = true;
      Serial.printf("[wifi] Sees \"%s\" on channel %d, signal %d dBm\n",
                    WIFI_SSID, WiFi.channel(i), WiFi.RSSI(i));
    }
  }
  if (!found) {
    Serial.printf("[wifi] \"%s\" not visible among %d networks (2.4 GHz only)\n", WIFI_SSID, n);
    // Point at likely candidates: same first 3 letters (a router's 2.4 GHz twin), or hidden.
    String prefix = String(WIFI_SSID).substring(0, 3);
    for (int i = 0; i < n; i++) {
      String name = WiFi.SSID(i);
      if (name.length() == 0 || name.startsWith(prefix)) {
        Serial.printf("[wifi]   candidate: \"%s\" channel %d, signal %d dBm\n",
                      name.length() ? name.c_str() : "(hidden)", WiFi.channel(i), WiFi.RSSI(i));
      }
    }
  }
  WiFi.scanDelete();
}

// Keep trying, and say why it is failing instead of printing dots.
void connectWifi() {
  WiFi.mode(WIFI_STA);
  reportTargetNetwork();
  for (int attempt = 1; WiFi.status() != WL_CONNECTED; attempt++) {
    Serial.printf("[wifi] Joining \"%s\" (attempt %d)\n", WIFI_SSID, attempt);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
      delay(500);
      if (i % 10 == 9) Serial.printf("[wifi] %s\n", wifiStatusName(WiFi.status()));
    }
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.disconnect();
      delay(1000);
      reportTargetNetwork();
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(500);

  // Power on the e-ink panel
  pinMode(7, OUTPUT);
  digitalWrite(7, HIGH);

  EPD_GPIOInit();
  EPD_Clear();
  EPD_Sleep();

  connectWifi();
  Serial.printf("[wifi] Connected, board IP %s, server %s\n",
                WiFi.localIP().toString().c_str(), SERVER_BASE);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[wifi] Reconnecting...");
    WiFi.reconnect();
    delay(POLL_INTERVAL_MS);
    return;
  }

  unsigned long now = millis();

  if (lastPollAt == 0 || now - lastPollAt >= POLL_INTERVAL_MS) {
    lastPollAt = now;
    long currentId = -1;
    int frames = 1;
    if (fetchStatus(currentId, frames) && currentId != lastSeenId) {
      frames = constrain(frames, 1, MAX_FRAMES);
      Serial.printf("[poll] New memory (id=%ld, %d frames), fetching...\n", currentId, frames);
      const char* path = frames > 1 ? "/generated/latest-frames.bin" : "/generated/latest-eink.bin";
      if (fetchFrames(path, frames)) {
        startMemory(frames);
        lastSeenId = currentId;
        Serial.println("[display] Updated.");
      }
    }
  }

  if (playing) {
    if (millis() - playStart >= PLAY_MS) {
      restOnFirstFrame();
    } else if (millis() - lastFrameAt >= FRAME_MS) {
      lastFrameAt = millis();
      stepFlipbook();
    }
  }

  delay(10);
}
