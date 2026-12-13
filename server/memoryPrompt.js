function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function sentence(value) {
  const text = clean(value);
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function answerAt(answers, index) {
  return clean(answers[index]?.answer);
}

export function buildDraftMemory(answers) {
  const place = answerAt(answers, 0) || "an unnamed place";
  const detail = answerAt(answers, 1) || "one small detail";
  const surroundings = answerAt(answers, 2) || "the surrounding light and objects";

  return {
    title: place.length > 56 ? "A place almost remembered" : place,
    caption: `Held detail: ${sentence(detail)}`,
    frames: [
      { caption: `The place: ${place}` },
      { caption: `The detail: ${detail}` },
      { caption: `Around it: ${surroundings}` }
    ],
    source: { place, detail, surroundings }
  };
}

export const STYLE_PRESETS = {
  dithered: `Black and white pixel dithering, Bayer matrix ordered dither pattern, high contrast, chunky square pixels, two-tone only, no gradients — halftone achieved purely through pixel density and arrangement, retro digital aesthetic.`,

  silhouette: `Bold silhouette style. Large solid black shapes on pure white background. No texture, no gradients, no midtones, no outlines — just flat black fills. Objects and spaces are reduced to their essential shadow shape. Negative space is generous. Feels like shadow puppets or cut paper. Stark, graphic, immediate.`,

  contour: `Sparse contour line art. Thin black outlines only on a pure white background. No fill, no shading, no hatching. Lines are minimal — just enough to describe the shape. Like a loose coloring book page or a quick ink sketch with a fine pen. Lots of white space. Clean and open.`,

  risograph: `Risograph / flat graphic poster style. Bold solid geometric shapes, pure black on white. Hard edges, no gradients, no texture. Flat areas of black with clear white space between them. Graphic and modern, like a two-color screen print. High contrast, zero midtones.`,

  linocut: `Linocut print style with large bold cuts. Big open white areas carved into solid black masses — or bold black marks on white. Chunky, imperfect edges. No fine crosshatching, no small detail — only large graphic marks. Think a child's potato stamp but intentional and dramatic. Very high contrast.`,

  bitmap: `1-bit dithered bitmap art. Grayscale tones are rendered entirely through dithering patterns — checkerboard grids, ordered dot matrices, and pixel-level noise that simulate shading without any true gray. Dark areas are dense black pixel clusters, light areas are sparse. Transitions between tones show visible dither patterns: checkerboard, Bayer matrix, or ordered halftone dots. Think Dither Boy, early Macintosh dithering, or CRT-era computer graphics. Black background preferred — subjects emerge in white/light dithered pixels from the dark ground. Moody, textured, atmospheric.`,
};

const SHARED_RULES = `No faces, no text, no numbers, no color. Black and white only.`;

// The sheet is cut into a 3x2 grid of square frames, each cropped to the e-ink
// screen's 4:3 shape, and played forward then backward (1-6-1) on the box.
// Same prompt as the web version (natkasman.com/memory-printer).
export function buildGenerationPrompt(memory, style = "dithered") {
  const { place, detail, surroundings } = memory.source;
  const styleDesc = STYLE_PRESETS[style] || STYLE_PRESETS.dithered;

  return `A stop-motion animation sprite sheet: exactly 6 consecutive frames of one short movement, arranged in a grid of 3 columns and 2 rows, read left to right, then top to bottom. Landscape sheet, every frame an equal square.

Style: ${styleDesc} Handmade stop-motion feel.

${SHARED_RULES}

Memory content:
- Place: ${place}
- The detail to animate: ${detail}
- The surrounding environment: ${surroundings}

Animation:
- Every frame is the same close-up of the detail, from the exact same fixed camera position, framing and lighting. The place and surroundings appear only as background, light and texture behind it.
- Only the moving part changes between frames. Choose the gentlest motion that naturally belongs to the detail: hands working, steam rising, light flickering, fabric stirring, water rippling, leaves moving.
- Frames 1 to 6 advance one continuous motion in small, even steps, so that playing them forward and then backward makes a smooth loop.
- Keep the moving detail in the middle of each frame; the top and bottom edges may be cropped.

Layout: all 6 frames fill the sheet edge to edge. No gutters, no borders, no dividing lines, no margins, no frame numbers, no captions. Exactly 6 frames, all complete, nothing cropped.`;
}

// Fixed sample memory used for style testing in the controller
export const TEST_MEMORY = {
  source: {
    place: "a small café in winter, steamed-up windows, wooden chairs",
    detail: "a ceramic coffee cup, half-empty, leaving a ring on the table",
    surroundings: "low afternoon light, the sound of rain outside, a coat on the back of a chair"
  }
};
