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

static const int  BIN_SIZE         = EPD_W * EPD_H / 8;  // 15000 bytes
static const long POLL_INTERVAL_MS = 5000;

// ── STATE ─────────────────────────────────────────────────────────────────────

static long    lastSeenId = -1;
static uint8_t pixelBuf[BIN_SIZE];

// ── HELPERS ───────────────────────────────────────────────────────────────────

bool fetchStatus(long& outId) {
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
  return true;
}

bool fetchImage() {
  HTTPClient http;
  http.begin(String(SERVER_BASE) + "/generated/latest-eink.bin");
  http.setTimeout(10000);
  int code = http.GET();
  if (code != 200) {
    Serial.printf("[image] HTTP %d\n", code);
    http.end();
    return false;
  }

  WiFiClient* stream = http.getStreamPtr();
  int received = 0;
  unsigned long deadline = millis() + 8000;
  while (received < BIN_SIZE && millis() < deadline) {
    if (stream->available()) {
      pixelBuf[received++] = stream->read();
    }
  }
  http.end();

  if (received != BIN_SIZE) {
    Serial.printf("[image] Expected %d bytes, got %d\n", BIN_SIZE, received);
    return false;
  }
  return true;
}

void showImage() {
  EPD_Init_Fast(Fast_Seconds_1_5s);
  EPD_Display_Fast(pixelBuf);
  EPD_Sleep();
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

  long currentId = -1;
  if (fetchStatus(currentId) && currentId != lastSeenId) {
    Serial.printf("[poll] New memory (id=%ld), fetching...\n", currentId);
    if (fetchImage()) {
      showImage();
      lastSeenId = currentId;
      Serial.println("[display] Updated.");
    }
  }

  delay(POLL_INTERVAL_MS);
}
