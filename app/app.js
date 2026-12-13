const defaultQuestions = [
  {
    text: "Describe a fond memory.\nWhere were you? Who were you with?",
    helper: "Name the place in your own way: a room, a street, a season, a kind of light."
  },
  {
    text: "What detail do you remember most clearly?",
    helper: "A sleeve, a cup, wallpaper, weather, a sound, a smell, a gesture."
  },
  {
    text: "If you look around inside the memory, what else is there?",
    helper: "Light, furniture, weather, clothing, shadows, hands, a doorway, a table, a street corner."
  },
];

let questions = defaultQuestions.map(q => ({ ...q }));

const state = {
  step: 0,
  answers: questions.map((question) => question.type === "multi" ? [] : "")
};

const questionText = document.querySelector("#questionText");
const answerForm = document.querySelector("#answerForm");
const answerInput = document.querySelector("#answerInput");
const feelingOptions = document.querySelector("#feelingOptions");
const backButton = document.querySelector("#backButton");
const nextButton = document.querySelector("#nextButton");
const resultPanel = document.querySelector("#resultPanel");
const generationState = document.querySelector("#generationState");
const instructionKicker = document.querySelector("#instructionKicker");
const instructionText = document.querySelector("#instructionText");
const instructionHelper = document.querySelector("#instructionHelper");
const einkPreview = document.querySelector("#einkPreview");
const einkImage = document.querySelector("#einkImage");
const printButton = document.querySelector("#printButton");

const dustFrame = document.querySelector("#dustFrame");
const dustCanvas = document.querySelector("#dustCanvas");
const resetButton = document.querySelector("#resetButton");
const interview = document.querySelector(".interview");
const voiceInput = document.querySelector("#voiceInput");
const micButton = document.querySelector("#micButton");
const micLabel = document.querySelector("#micLabel");
const transcript = document.querySelector("#transcript");
const typeToggle = document.querySelector("#typeToggle");

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const recognition = SpeechRecognition ? new SpeechRecognition() : null;
let isTypingMode = true;
let savedTranscript = "";

if (recognition) {
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";

  let isListening = false;
  let isHeld = false;

  const setIdle = () => {
    isListening = false;
    micButton.classList.remove("listening");
    micLabel.textContent = transcript.textContent ? "Hold to add more" : "Hold to speak";
  };

  recognition.onstart = () => {
    isListening = true;
    micButton.classList.add("listening");
    micLabel.textContent = "Release to stop";
  };

  recognition.onresult = (event) => {
    const current = Array.from(event.results).map(r => r[0].transcript).join("");
    const full = savedTranscript ? `${savedTranscript} ${current}` : current;
    transcript.textContent = full;
    answerInput.value = full;
  };

  recognition.onend = () => {
    isListening = false;
    if (isHeld) {
      try { recognition.start(); } catch {}
    } else {
      setIdle();
    }
  };

  recognition.onerror = () => {
    isListening = false;
    if (!isHeld) setIdle();
  };

  const startListening = () => {
    isHeld = true;
    if (isListening) return;
    savedTranscript = transcript.textContent.trim();
    try { recognition.start(); } catch {}
  };

  const stopListening = () => {
    isHeld = false;
    if (!isListening) return;
    recognition.stop();
  };

  micButton.addEventListener("mousedown", startListening);
  micButton.addEventListener("touchstart", (e) => { e.preventDefault(); startListening(); });
  micButton.addEventListener("mouseup", stopListening);
  micButton.addEventListener("mouseleave", stopListening);
  micButton.addEventListener("touchend", stopListening);
} else {
  micButton.hidden = true;
  typeToggle.hidden = true;
}

renderQuestion();

typeToggle.addEventListener("click", () => {
  isTypingMode = !isTypingMode;
  if (recognition && micButton.classList.contains("listening")) recognition.stop();
  voiceInput.hidden = isTypingMode;
  answerInput.hidden = !isTypingMode;
  typeToggle.textContent = isTypingMode ? "speak instead" : "type instead";
  if (!isTypingMode) answerInput.value = transcript.textContent;
  if (isTypingMode) { answerInput.value = transcript.textContent; answerInput.focus(); }
});

function resetVoiceState() {
  if (recognition && micButton.classList.contains("listening")) recognition.stop();
  transcript.textContent = "";
  savedTranscript = "";
  isTypingMode = true;
  voiceInput.hidden = true;
  answerInput.hidden = false;
  typeToggle.hidden = false;
  typeToggle.textContent = "speak instead";
  micLabel.textContent = "hold to speak";
  micButton.classList.remove("listening");
}

function renderQuestion() {
  const question = questions[state.step];
  const isMulti = question.type === "multi";
  // Each "\n"-separated part is its own line, balanced on its own when it wraps.
  // The space between lines keeps screen readers from running sentences together.
  questionText.replaceChildren(...question.text.split("\n").flatMap((part, i) => {
    const line = document.createElement("span");
    line.className = "question-line";
    line.textContent = part;
    return i === 0 ? [line] : [document.createTextNode(" "), line];
  }));
  feelingOptions.hidden = !isMulti;
  backButton.disabled = state.step === 0;
  nextButton.textContent = state.step === questions.length - 1 ? "make it →" : "next →";

  if (isMulti) {
    voiceInput.hidden = true;
    answerInput.hidden = true;
    renderFeelingOptions(question);
  } else {
    resetVoiceState();
    answerInput.value = state.answers[state.step];
    if (state.answers[state.step]) transcript.textContent = state.answers[state.step];
  }
}

function renderFeelingOptions(question) {
  const selected = state.answers[state.step];
  const selectedCount = selected.length;
  feelingOptions.innerHTML = `<legend>Choose up to ${question.maxChoices}</legend>`;

  question.options.forEach((option) => {
    const label = document.createElement("label");
    label.className = "feeling-choice";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "feeling";
    input.value = option;
    input.checked = selected.includes(option);
    input.disabled = !input.checked && selectedCount >= question.maxChoices;

    const span = document.createElement("span");
    span.textContent = option;

    label.append(input, span);
    feelingOptions.append(label);
  });
}

function collectPayload() {
  return {
    answers: questions.map((question, index) => ({
      question: question.text,
      answer: Array.isArray(state.answers[index]) ? state.answers[index].join(", ") : state.answers[index].trim()
    }))
  };
}

// Bumped on every new memory and on "begin again", so a reply that arrives for an
// abandoned run is ignored instead of taking over the screen.
let generationRun = 0;
let activeLoader = null;

async function generateMemory() {
  const run = ++generationRun;
  interview.hidden = true;
  resultPanel.hidden = false;
  generationState.textContent = "Creating your memory";
  instructionKicker.textContent = "one moment";
  instructionText.innerHTML = "Creating<br>your memory...";
  instructionHelper.textContent = "";
  printButton.hidden = true;
  einkPreview.hidden = true;
  dustFrame.hidden = false;
  activeLoader?.stop();
  const loader = activeLoader = startDustLoader(memoryWords());

  try {
    const response = await fetch("/api/memories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(collectPayload())
    });

    const result = await response.json();
    if (run !== generationRun) return;

    if (!response.ok) {
      throw new Error(result?.detail || result?.error || "The memory could not be made yet.");
    }

    // While the ESP32 polls (up to 5s) and the e-ink refreshes (~1.5s), the dust on
    // screen drifts away: the memory leaves the laptop for the box.
    await Promise.all([new Promise(r => setTimeout(r, 7000)), loader.fadeAway()]);
    if (run !== generationRun) return;
    loader.stop();
    activeLoader = null;
    dustFrame.hidden = true;

    generationState.textContent = "Ready";
    instructionKicker.textContent = "Your memory is ready";
    instructionText.innerHTML = "Open the box<br>in front of the laptop";
    instructionHelper.textContent = "";
    printButton.hidden = false;
  } catch (error) {
    if (run !== generationRun) return;
    loader.stop();
    activeLoader = null;
    dustFrame.hidden = true;
    generationState.textContent = "Something went wrong";
    instructionKicker.textContent = "";
    instructionText.innerHTML = "";
    instructionHelper.textContent = error?.message || "We couldn't make your memory this time. You can try again or begin a new one.";
  }
}

answerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const question = questions[state.step];

  if (question.type === "multi") {
    const selected = Array.from(feelingOptions.querySelectorAll("input:checked")).map((input) => input.value);
    if (selected.length === 0) return;
    state.answers[state.step] = selected;
  } else {
    state.answers[state.step] = answerInput.value.trim();
  }

  if (state.step < questions.length - 1) {
    state.step += 1;
    const next = questions[state.step];

    if (next.type !== "multi") {
      nextButton.disabled = true;
      const answeredSoFar = questions.slice(0, state.step).map((q, i) => ({
        question: q.text,
        answer: Array.isArray(state.answers[i]) ? state.answers[i].join(", ") : state.answers[i]
      }));

      try {
        const res = await fetch("/api/next-question", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: answeredSoFar, nextQuestion: next.text })
        });
        const data = await res.json();
        if (data.question === null) {
          state.step += 1;
        } else if (data.question) {
          questions[state.step] = { ...next, text: data.question };
        }
      } catch {
        // fall through to default question
      } finally {
        nextButton.disabled = false;
      }
    }

    renderQuestion();
    return;
  }

  generateMemory();
});

backButton.addEventListener("click", () => {
  const question = questions[state.step];
  if (question.type === "multi") {
    state.answers[state.step] = Array.from(feelingOptions.querySelectorAll("input:checked")).map((input) => input.value);
  } else {
    state.answers[state.step] = answerInput.value.trim();
  }
  state.step = Math.max(0, state.step - 1);
  renderQuestion();
});

// ---- Loading: words to dust ----
// While the memory is made, the visitor's own words appear in the frame one at a
// time, come apart into dither dots, and drift down as dust that slowly fades.
// Everything steps at a stop-motion 3 fps. When the memory is ready the dust
// drifts away to an empty frame while the box's e-ink screen updates.
// (Same loader as the portfolio's web version, shaped like the 400x300 e-ink screen.)

const DUST_MS = 300;                    // one stop-motion beat
const DUST_W = 480, DUST_H = 360;       // canvas px, 4:3 like the e-ink screen
const DOT = 4;                          // canvas px per dot
const GRID_W = DUST_W / DOT, GRID_H = DUST_H / DOT;
const INK = "#141414";
const reduceMotionLoader = window.matchMedia("(prefers-reduced-motion: reduce)");
const STOP_WORDS = new Set(("the and was were with that this there then them they their our ours " +
  "for from into onto over under about just very really some any all its it's i'm i've " +
  "you your yours she her hers him his who what when where which while would could should " +
  "had has have been being are not but out off one two too also only like felt feel").split(" "));
const FALLBACK_WORDS = ["light", "a window", "someone", "warmth", "late afternoon", "a voice"];

// Distinct, meaningful words from the visitor's answers, in the order they wrote them.
function memoryWords() {
  const text = collectPayload().answers.map((a) => a.answer).join(" ").toLowerCase();
  const words = text.replace(/[^\p{L}\p{N}'\s-]/gu, " ").split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const unique = [...new Set(words)].slice(0, 14);
  return unique.length >= 3 ? unique : [...unique, ...FALLBACK_WORDS].slice(0, 6);
}

// The word drawn in the pixel font, sampled onto the dot grid.
function wordDots(word) {
  const c = document.createElement("canvas");
  c.width = DUST_W;
  c.height = DUST_H;
  const ctx = c.getContext("2d");
  let size = 104;
  const setFont = () => { ctx.font = `${size}px GothicPixel, serif`; };
  setFont();
  while (ctx.measureText(word).width > DUST_W * 0.82 && size > 40) { size -= 8; setFont(); }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(word, DUST_W / 2, DUST_H * 0.42);
  const { data } = ctx.getImageData(0, 0, DUST_W, DUST_H);
  // A dot is on if the letter covers enough of it; the pixel font's strokes are thin,
  // so sampling only the dot's center would leave a faint dotted outline.
  const dots = [];
  for (let gy = 0; gy < GRID_H; gy++) {
    for (let gx = 0; gx < GRID_W; gx++) {
      let ink = 0;
      for (let y = gy * DOT; y < (gy + 1) * DOT; y++) {
        for (let x = gx * DOT; x < (gx + 1) * DOT; x++) ink += data[(y * DUST_W + x) * 4 + 3];
      }
      if (ink > 255 * DOT * DOT * 0.2) dots.push({ x: gx, y: gy });
    }
  }
  return dots;
}

const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function startDustLoader(words) {
  dustCanvas.width = DUST_W;
  dustCanvas.height = DUST_H;
  const ctx = dustCanvas.getContext("2d");
  const dust = new Uint8Array(GRID_W * GRID_H);   // beats of life left per dot; 0 = empty
  let particles = [];
  let step = 0;
  let wordIndex = 0;
  let nextWordAt = 1;
  let spawning = true;
  let timer = 0;
  let fontReady = false;
  let onEmpty = null;
  document.fonts.load("104px GothicPixel").finally(() => { fontReady = true; });

  const settle = (x, y, life) => {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return;
    dust[y * GRID_W + x] = Math.max(dust[y * GRID_W + x], life);
  };

  const spawnWord = () => {
    const word = words[wordIndex++ % words.length];
    for (const d of wordDots(word)) {
      particles.push({
        x: d.x, y: d.y,
        showAt: step + rand(0, 2),            // letters assemble over a few beats
        fallAt: step + rand(5, 8),            // hold, then come apart
        landAt: 0,
        vx: 0, vy: 0,
      });
    }
  };

  const draw = () => {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, DUST_W, DUST_H);
    ctx.fillStyle = INK;
    for (let i = 0; i < dust.length; i++) {
      const life = dust[i];
      if (!life || (life < 4 && Math.random() < 0.4)) continue;   // thinning as it fades
      ctx.fillRect((i % GRID_W) * DOT, Math.floor(i / GRID_W) * DOT, DOT, DOT);
    }
    for (const p of particles) {
      if (step >= p.showAt) ctx.fillRect(p.x * DOT, p.y * DOT, DOT, DOT);
    }
  };

  const tick = () => {
    step++;
    if (spawning && fontReady && step >= nextWordAt) { spawnWord(); nextWordAt = step + 10; }

    // Dust fades; a little new dust keeps the frame breathing even between words.
    for (let i = 0; i < dust.length; i++) if (dust[i]) dust[i]--;
    const ambient = spawning ? Math.min(50, 8 + step * 2) : 0;
    for (let i = 0; i < ambient; i++) settle(rand(0, GRID_W - 1), rand(0, GRID_H - 1), rand(3, 10));

    // Letters come apart: once fading away, everything still standing lets go too.
    particles = particles.filter((p) => {
      if (spawning && step < p.fallAt) {
        if (step >= p.showAt && Math.random() < 0.06) { p.x += rand(-1, 1); }   // stop-motion boil
        return true;
      }
      if (!p.landAt) { p.landAt = step + rand(1, 4); p.vx = rand(-2, 2); p.vy = rand(1, 4); }
      p.x += p.vx + rand(-1, 1);
      p.y += p.vy;
      if (step >= p.landAt) { settle(p.x, p.y, spawning ? rand(8, 22) : rand(3, 8)); return false; }
      return true;
    });

    draw();
    if (onEmpty && !particles.length && !dust.some(Boolean)) { onEmpty(); onEmpty = null; }
  };

  if (reduceMotionLoader.matches) {
    // A still: the first word, quietly, with no movement.
    document.fonts.load("104px GothicPixel").finally(() => {
      for (const d of wordDots(words[0])) settle(d.x, d.y, 1);
      draw();
    });
  } else {
    draw();
    timer = setInterval(tick, DUST_MS);
  }

  return {
    stop() {
      clearInterval(timer);
      ctx.clearRect(0, 0, DUST_W, DUST_H);
    },
    // Stop adding words and let everything fall and fade to an empty frame.
    fadeAway() {
      if (reduceMotionLoader.matches) return Promise.resolve();
      spawning = false;
      return new Promise((resolve) => { onEmpty = resolve; });
    },
  };
}

resetButton.addEventListener("click", () => {
  generationRun++;
  activeLoader?.stop();
  activeLoader = null;
  dustFrame.hidden = true;
  state.step = 0;
  state.answers = questions.map((question) => question.type === "multi" ? [] : "");
  questions = defaultQuestions.map(q => ({ ...q }));
  resultPanel.hidden = true;
  einkPreview.hidden = true;
  einkImage.src = "";
  printButton.hidden = true;
  interview.hidden = false;
  renderQuestion();
});

feelingOptions.addEventListener("change", () => {
  const question = questions[state.step];
  if (question.type !== "multi") return;
  state.answers[state.step] = Array.from(feelingOptions.querySelectorAll("input:checked")).map((input) => input.value);
  renderFeelingOptions(question);
});

printButton.addEventListener("click", async () => {
  generationState.textContent = "Print layout queued";
  await fetch("/api/print-strip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(collectPayload())
  }).catch(() => undefined);
});

// Animated mesh gradient background
(function () {
  const blobs = [
    { color: '95,100%,74%', ox: 0.40, oy: 0.20, fx: 0.00028, fy: 0.00021, phase: 0.0, amp: 0.38 },
    { color: '120,40%,62%', ox: 0.80, oy: 0.05, fx: 0.00019, fy: 0.00030, phase: 1.3, amp: 0.40 },
    { color: '193,100%,74%',ox: 0.05, oy: 0.50, fx: 0.00035, fy: 0.00017, phase: 2.6, amp: 0.36 },
    { color: '127,64%,71%', ox: 0.75, oy: 0.55, fx: 0.00024, fy: 0.00027, phase: 0.8, amp: 0.38 },
    { color: '130,0%,100%', ox: 0.05, oy: 0.90, fx: 0.00015, fy: 0.00023, phase: 4.1, amp: 0.42 },
    { color: '128,87%,85%', ox: 0.75, oy: 0.90, fx: 0.00029, fy: 0.00020, phase: 3.5, amp: 0.37 },
    { color: '95,59%,83%',  ox: 0.05, oy: 0.05, fx: 0.00022, fy: 0.00028, phase: 5.2, amp: 0.39 },
  ];

  let t = 0;
  const SPEED = 0.4; // 1 = original drift speed; 0.4 = 60% slower
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function tick() {
    t += SPEED;
    const stops = blobs.map(b => {
      const x = ((b.ox + Math.sin(t * b.fx * 60 + b.phase) * b.amp) * 100).toFixed(1);
      const y = ((b.oy + Math.cos(t * b.fy * 47 + b.phase + 1) * b.amp) * 100).toFixed(1);
      return `radial-gradient(at ${x}% ${y}%, hsla(${b.color},1) 0px, transparent 50%)`;
    });
    document.body.style.backgroundImage = stops.join(',');
    // Reduced motion: paint the gradient once and hold it still.
    if (!reduceMotion.matches) requestAnimationFrame(tick);
  }
  tick();
  reduceMotion.addEventListener('change', () => { if (!reduceMotion.matches) tick(); });
})();

// Cursor sparkle effect
(function () {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9999;";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener("resize", resize);

  // Glow palette: warm cream, sage, pale gold, soft white, light green
  const palette = [
    [240, 235, 200],
    [180, 220, 150],
    [255, 248, 220],
    [200, 230, 175],
    [220, 240, 200],
  ];

  const sparkles = [];
  let prevX = -999, prevY = -999;

  window.addEventListener("mousemove", (e) => {
    const dx = e.clientX - prevX, dy = e.clientY - prevY;
    if (dx * dx + dy * dy < 64) return;
    prevX = e.clientX;
    prevY = e.clientY;

    const n = Math.random() < 0.35 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const c = palette[Math.floor(Math.random() * palette.length)];
      sparkles.push({
        x: e.clientX + (Math.random() - 0.5) * 28,
        y: e.clientY + (Math.random() - 0.5) * 28,
        r: 7 + Math.random() * 10,
        life: 0.75 + Math.random() * 0.25,
        decay: 0.014 + Math.random() * 0.014,
        vx: (Math.random() - 0.5) * 0.7,
        vy: -0.5 - Math.random() * 0.7,
        color: c,
      });
    }
  });

  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = sparkles.length - 1; i >= 0; i--) {
      const s = sparkles[i];
      s.life -= s.decay;
      if (s.life <= 0) { sparkles.splice(i, 1); continue; }
      s.x += s.vx;
      s.y += s.vy;
      s.vy += 0.012;

      const [r, g, b] = s.color;
      ctx.save();
      ctx.globalAlpha = s.life * 0.4;
      ctx.shadowBlur = s.r * 14;
      ctx.shadowColor = `rgb(${r},${g},${b})`;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      // second pass for extra spread
      ctx.globalAlpha = s.life * 0.15;
      ctx.shadowBlur = s.r * 28;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * 0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    requestAnimationFrame(tick);
  }
  tick();
})();
