// The Fridge at 3 A.M. — "The Great Chocolate Heist"
// One frame, one joke: at 3 a.m. the fridge food builds a wobbling
// human pyramid so the little strawberry on top can steal the
// forbidden chocolate bar from the top shelf, while the milk carton
// keeps watch with a flashlight. Everyone freezes and stares at you,
// caught in the fridge light.
// Pure Node, no dependencies, no network. Writes a 1024x1024 PNG.
import { deflateSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const W = 1024;
const H = 1024;
type RGB = [number, number, number];
const px = new Uint8Array(W * H * 4);

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  const t = Math.min(1, a);
  px[i] = Math.round(px[i] * (1 - t) + c[0] * t);
  px[i + 1] = Math.round(px[i + 1] * (1 - t) + c[1] * t);
  px[i + 2] = Math.round(px[i + 2] * (1 - t) + c[2] * t);
  px[i + 3] = 255;
}

// Signed-distance shape painter: sdf(x,y) < 0 means inside.
function paint(
  x0: number, y0: number, x1: number, y1: number,
  sdf: (x: number, y: number) => number, c: RGB, alpha = 1,
): void {
  const xa = Math.max(0, Math.floor(x0)), xb = Math.min(W - 1, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0)), yb = Math.min(H - 1, Math.ceil(y1));
  for (let y = ya; y <= yb; y++)
    for (let x = xa; x <= xb; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      if (d < 1) blend(x, y, c, alpha * Math.min(1, Math.max(0, 0.5 - d)));
    }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function rrect(x: number, y: number, w: number, h: number, r: number, c: RGB, a = 1): void {
  paint(x - 2, y - 2, x + w + 2, y + h + 2, (X, Y) => {
    const qx = Math.abs(X - (x + w / 2)) - (w / 2 - r);
    const qy = Math.abs(Y - (y + h / 2)) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  }, c, a);
}
function rect(x: number, y: number, w: number, h: number, c: RGB, a = 1): void {
  rrect(x, y, w, h, 0.01, c, a);
}
function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, a = 1, rot = 0): void {
  const R = Math.max(rx, ry) + 2;
  const cs = Math.cos(-rot), sn = Math.sin(-rot);
  paint(cx - R, cy - R, cx + R, cy + R, (X, Y) => {
    const dx = X - cx, dy = Y - cy;
    const lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
    const k = Math.hypot(lx / rx, ly / ry);
    return (k - 1) * Math.min(rx, ry);
  }, c, a);
}
function circle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  ellipse(cx, cy, r, r, c, a);
}
function capsule(x1: number, y1: number, x2: number, y2: number, r: number, c: RGB, a = 1): void {
  paint(Math.min(x1, x2) - r - 2, Math.min(y1, y2) - r - 2,
    Math.max(x1, x2) + r + 2, Math.max(y1, y2) + r + 2, (X, Y) => {
      const vx = x2 - x1, vy = y2 - y1;
      const t = clamp(((X - x1) * vx + (Y - y1) * vy) / (vx * vx + vy * vy || 1), 0, 1);
      return Math.hypot(X - (x1 + vx * t), Y - (y1 + vy * t)) - r;
    }, c, a);
}
function poly(pts: [number, number][], c: RGB, a = 1): void {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  paint(Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2,
    (X, Y) => {
      let inside = false, best = 1e9;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > Y) !== (yj > Y) && X < ((xj - xi) * (Y - yi)) / (yj - yi) + xi)
          inside = !inside;
        const vx = xj - xi, vy = yj - yi;
        const t = clamp(((X - xi) * vx + (Y - yi) * vy) / (vx * vx + vy * vy || 1), 0, 1);
        best = Math.min(best, Math.hypot(X - (xi + vx * t), Y - (yi + vy * t)));
      }
      return inside ? -best : best;
    }, c, a);
}
function ring(cx: number, cy: number, r: number, thick: number, c: RGB, a = 1): void {
  paint(cx - r - thick, cy - r - thick, cx + r + thick, cy + r + thick,
    (X, Y) => Math.abs(Math.hypot(X - cx, Y - cy) - r) - thick / 2, c, a);
}
function arc(cx: number, cy: number, r: number, a0: number, a1: number, thick: number, c: RGB): void {
  let prev: [number, number] | null = null;
  for (let i = 0; i <= 24; i++) {
    const t = a0 + ((a1 - a0) * i) / 24;
    const p: [number, number] = [cx + r * Math.cos(t), cy + r * Math.sin(t)];
    if (prev) capsule(prev[0], prev[1], p[0], p[1], thick / 2, c);
    prev = p;
  }
}
function star(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4 - Math.PI / 2;
    const rr = i % 2 === 0 ? r : r * 0.34;
    pts.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)]);
  }
  poly(pts, c, a);
}

// Palette
const INK: RGB = [24, 28, 52];
const NIGHT: RGB = [13, 17, 42];
const NIGHT2: RGB = [27, 34, 74];
const FRIDGE: RGB = [196, 232, 244];
const FRIDGE_D: RGB = [140, 196, 222];
const SHELF: RGB = [226, 246, 252];
const GLOW: RGB = [255, 244, 190];
const RED: RGB = [226, 54, 74];
const PINK: RGB = [255, 150, 168];
const CHEESE: RGB = [255, 193, 55];
const CHEESE_D: RGB = [232, 150, 28];
const GREEN: RGB = [74, 178, 92];
const GREEN_D: RGB = [38, 128, 66];
const CREAM: RGB = [255, 248, 230];
const BROWN: RGB = [122, 72, 40];
const CHOCO: RGB = [92, 50, 30];
const GOLD: RGB = [255, 205, 66];
const WHITE: RGB = [255, 255, 255];

// ---- background: dark kitchen at 3 a.m. ----
for (let y = 0; y < H; y++) {
  const t = y / H;
  const c: RGB = [
    Math.round(NIGHT[0] + (NIGHT2[0] - NIGHT[0]) * t),
    Math.round(NIGHT[1] + (NIGHT2[1] - NIGHT[1]) * t),
    Math.round(NIGHT[2] + (NIGHT2[2] - NIGHT[2]) * t),
  ];
  rect(0, y, W, 1, c);
}
// window moonlight, left
rrect(38, 60, 150, 190, 14, [38, 52, 104]);
rrect(48, 70, 130, 170, 10, [64, 92, 160]);
circle(140, 118, 30, [245, 240, 205]);
circle(128, 110, 26, [64, 92, 160]);
star(76, 96, 7, WHITE, 0.9); star(96, 160, 5, WHITE, 0.8); star(152, 196, 6, WHITE, 0.8);
rect(108, 70, 7, 170, [38, 52, 104]); rect(48, 150, 130, 7, [38, 52, 104]);
// wall clock showing 3:00
circle(104, 340, 52, INK);
circle(104, 340, 44, CREAM);
for (let i = 0; i < 12; i++) {
  const t = (i * Math.PI) / 6;
  circle(104 + 36 * Math.sin(t), 340 - 36 * Math.cos(t), i % 3 === 0 ? 4 : 2.4, INK);
}
capsule(104, 340, 104, 308, 5, INK);          // minute hand up
capsule(104, 340, 134, 340, 6, RED);         // hour hand on 3
circle(104, 340, 6, INK);

// ---- fridge body, door swung open toward viewer ----
rrect(196, 66, 632, 902, 34, [70, 96, 138]);            // outer shell shadow edge
rrect(212, 82, 600, 870, 28, FRIDGE);                    // interior
// cold gradient inside
for (let y = 82; y < 952; y += 4) {
  const t = (y - 82) / 870;
  rect(224, y, 576, 4, [
    Math.round(214 - 44 * t), Math.round(242 - 34 * t), Math.round(250 - 18 * t),
  ], 0.55);
}
rrect(212, 82, 600, 870, 28, WHITE, 0);                  // (keeps edges crisp below)
// interior light + glow cone
ellipse(512, 150, 280, 86, GLOW, 0.35);
rrect(452, 96, 120, 30, 14, [255, 250, 214]);
rrect(452, 96, 120, 30, 14, GOLD, 0.35);
poly([[452, 126], [572, 126], [760, 560], [264, 560]], GLOW, 0.13);
// shelves
for (const sy of [300, 566, 832]) {
  rrect(232, sy, 560, 16, 7, SHELF);
  rect(232, sy + 12, 560, 5, FRIDGE_D, 0.8);
}
rrect(232, 916, 560, 18, 8, SHELF);
// open door on the right, angled
poly([[812, 96], [958, 150], [958, 916], [812, 952]], [168, 208, 230]);
poly([[828, 130], [940, 176], [940, 884], [828, 916]], [206, 238, 250]);
for (const dy of [330, 540, 750]) {
  poly([[836, dy], [932, dy + 34], [932, dy + 52], [836, dy + 18]], FRIDGE_D);
}
// door jars
rrect(862, 250, 46, 74, 10, RED); rrect(862, 238, 46, 16, 6, GOLD);
rrect(862, 452, 46, 74, 10, GREEN); rrect(862, 440, 46, 16, 6, INK);
ellipse(885, 292, 13, 18, WHITE, 0.35);

// ---- top shelf: the forbidden chocolate, glowing like treasure ----
ellipse(668, 238, 118, 66, GOLD, 0.4);
ellipse(668, 238, 84, 46, GOLD, 0.4);
// chocolate bar, tilted, half out of gold foil
poly([[596, 196], [742, 172], [758, 262], [612, 288]], GOLD);
poly([[596, 196], [742, 172], [750, 214], [604, 240]], CHOCO);
for (let r = 0; r < 2; r++)
  for (let col = 0; col < 4; col++) {
    const bx = 612 + col * 34 + r * 3, by = 190 + r * 24 - col * 5;
    poly([[bx, by], [bx + 28, by - 4], [bx + 30, by + 16], [bx + 2, by + 20]], BROWN);
  }
star(578, 168, 16, GOLD); star(768, 150, 12, GOLD); star(782, 252, 10, WHITE, 0.95);
star(560, 262, 9, WHITE, 0.9);
// a little "keep out" string of chili lights guarding it
arc(668, 300, 128, Math.PI * 1.08, Math.PI * 1.92, 3, INK);
for (let i = 0; i < 7; i++) {
  const t = Math.PI * (1.14 + i * 0.12);
  const cx = 668 + 128 * Math.cos(t), cy = 300 + 128 * Math.sin(t);
  ellipse(cx, cy + 12, 8, 15, i % 2 ? RED : GOLD, 1, 0.3);
}
// sleepy yogurt on top shelf, oblivious
rrect(268, 222, 86, 78, 12, PINK);
rrect(260, 206, 102, 22, 10, WHITE);
circle(296, 256, 5, INK); circle(326, 256, 5, INK);
arc(311, 262, 12, 0.15 * Math.PI, 0.85 * Math.PI, 4, INK);
ellipse(311, 196, 16, 9, WHITE, 0.85); // Zzz puff
ellipse(336, 176, 12, 7, WHITE, 0.65);
ellipse(356, 160, 9, 6, WHITE, 0.45);
// eggs in a carton, top-left, watching
rrect(392, 262, 128, 38, 10, [214, 178, 138]);
for (const ex of [420, 456, 492]) {
  ellipse(ex, 244, 21, 27, CREAM);
  circle(ex - 6, 240, 3.4, INK); circle(ex + 7, 240, 3.4, INK);
}

// ---- the pyramid (middle + bottom shelves) ----
// shadows
ellipse(512, 826, 250, 30, [90, 140, 175], 0.45);

// BASE LEFT: big cheese wedge, straining
poly([[336, 826], [336, 656], [528, 826]], CHEESE);
poly([[336, 656], [528, 826], [336, 826]], CHEESE);
capsule(336, 656, 528, 826, 4, CHEESE_D);
for (const [hx, hy, hr] of [[384, 776, 19], [442, 804, 13], [374, 712, 11]] as const)
  circle(hx, hy, hr, CHEESE_D, 0.75);
// cheese face, eyes up at the strawberry
circle(402, 744, 17, WHITE); circle(446, 744, 17, WHITE);
circle(408, 736, 7.5, INK); circle(452, 736, 7.5, INK);
arc(424, 788, 16, 1.15 * Math.PI, 1.85 * Math.PI, 6, INK); // grimace (frown arc up)
capsule(352, 806, 318, 772, 11, CHEESE_D); circle(314, 768, 13, CHEESE_D); // arm braced

// BASE RIGHT: watermelon slice, other corner of the pyramid
poly([[552, 826], [736, 826], [644, 664]], RED);
poly([[552, 826], [736, 826], [720, 792], [568, 792]], GREEN_D);
poly([[568, 792], [720, 792], [644, 664]], [255, 120, 130]);
for (const [sx, sy] of [[610, 756], [644, 724], [678, 756], [644, 772]] as const)
  ellipse(sx, sy, 6, 9, INK);
circle(618, 742, 16, WHITE); circle(664, 742, 16, WHITE);
circle(612, 734, 7, INK); circle(658, 734, 7, INK); // eyes up-left
ellipse(641, 776, 10, 13, INK); // worried "o" mouth
capsule(712, 812, 742, 792, 10, GREEN_D); circle(746, 790, 12, GREEN_D);

// MIDDLE: pickle (left) + sausage (right), holding each other up
ellipse(428, 646, 52, 100, GREEN, 1, -0.22);
ellipse(428, 646, 38, 86, [104, 204, 118], 1, -0.22);
for (const [bx, by] of [[408, 594], [448, 630], [414, 690], [446, 718]] as const)
  circle(bx, by, 6, GREEN_D, 0.8);
circle(414, 600, 14, WHITE); circle(450, 596, 14, WHITE);
circle(420, 592, 6.5, INK); circle(456, 588, 6.5, INK);
arc(432, 630, 13, 0.1 * Math.PI, 0.9 * Math.PI, 5, INK); // nervous grin
capsule(470, 650, 528, 626, 10, GREEN_D); // arm to sausage
// sausage, curved, sweating
capsule(602, 740, 570, 556, 34, [196, 84, 66]);
capsule(602, 740, 570, 556, 24, [222, 116, 88]);
circle(556, 578, 14, WHITE); circle(592, 574, 14, WHITE);
circle(550, 570, 6.5, INK); circle(586, 566, 6.5, INK);
ellipse(574, 604, 9, 12, INK);
capsule(544, 648, 496, 630, 10, [176, 70, 54]); // arm back to pickle
// sweat drops flying
for (const [dx, dy] of [[492, 520], [640, 512], [664, 566], [372, 512]] as const) {
  poly([[dx, dy - 16], [dx + 10, dy + 8], [dx - 10, dy + 8]], [120, 210, 250]);
  circle(dx, dy + 8, 10, [120, 210, 250]);
}
// wobble motion lines around the pyramid
arc(512, 640, 268, Math.PI * 1.12, Math.PI * 1.34, 7, WHITE);
arc(512, 640, 268, Math.PI * 1.66, Math.PI * 1.88, 7, WHITE);
arc(512, 640, 300, Math.PI * 1.16, Math.PI * 1.3, 6, WHITE);
arc(512, 640, 300, Math.PI * 1.7, Math.PI * 1.84, 6, WHITE);

// TOP: little strawberry, standing on the pickle+sausage, reaching
// legs
capsule(492, 512, 478, 540, 9, RED); capsule(528, 512, 544, 538, 9, RED);
ellipse(474, 544, 15, 8, INK); ellipse(548, 542, 15, 8, INK); // shoes
// body: strawberry teardrop
poly([[512, 528], [452, 442], [466, 388], [512, 372], [558, 388], [572, 442]], RED);
ellipse(512, 442, 60, 62, RED);
poly([[512, 528], [462, 452], [562, 452]], RED);
ellipse(512, 452, 50, 52, [238, 80, 96]);
for (const [sx, sy] of [[482, 428], [512, 448], [542, 428], [496, 478], [528, 478], [512, 500]] as const)
  ellipse(sx, sy, 5, 8, [255, 226, 170]);
// leafy hair
poly([[512, 384], [452, 356], [486, 344], [492, 318], [520, 342], [548, 316], [552, 346], [580, 358]], GREEN);
capsule(512, 352, 522, 322, 7, GREEN_D);
// face: determined, tongue out, eyes locked on chocolate (up-right)
circle(490, 420, 15, WHITE); circle(528, 420, 15, WHITE);
circle(498, 412, 7, INK); circle(536, 412, 7, INK);
capsule(474, 398, 502, 406, 6, INK); capsule(544, 398, 518, 406, 6, INK); // brows
arc(509, 442, 14, 0.05 * Math.PI, 0.95 * Math.PI, 6, INK);
ellipse(509, 460, 10, 13, PINK); // tongue of concentration
circle(462, 444, 11, PINK, 0.8); circle(556, 444, 11, PINK, 0.8);
// one arm stretched WAY up toward the chocolate, fingers grabbing
capsule(556, 436, 622, 330, 11, RED);
circle(628, 322, 15, RED);
capsule(628, 322, 646, 298, 6, RED);
capsule(628, 322, 622, 294, 6, RED);
capsule(628, 322, 602, 304, 6, RED);
// dashed reach arc from fingers to the chocolate bar
for (let i = 0; i < 5; i++) {
  const t = i / 5;
  const ax = 640 + (612 - 640) * t, ay = 300 + (268 - 300) * t - Math.sin(t * Math.PI) * 14;
  circle(ax, ay, 4.5, GOLD);
}
// other arm windmilling for balance
capsule(460, 440, 398, 392, 11, RED);
circle(392, 388, 14, RED);
arc(392, 388, 34, Math.PI * 0.7, Math.PI * 1.5, 6, WHITE);

// ---- milk carton lookout, bottom-left, flashlight on the door ----
poly([[268, 916], [268, 800], [300, 762], [352, 762], [384, 800], [384, 916]], CREAM);
poly([[300, 762], [352, 762], [384, 800], [268, 800]], [190, 220, 245]);
rect(268, 838, 116, 34, [90, 160, 230]);
circle(326, 856, 13, WHITE);
poly([[326, 844], [338, 866], [314, 866]], [90, 160, 230]); // droplet logo
circle(306, 820, 12, WHITE); circle(344, 820, 12, WHITE);
circle(312, 820, 5.5, INK); circle(350, 820, 5.5, INK); // eyes toward door (right)
capsule(290, 800, 316, 806, 5, INK); capsule(360, 800, 336, 806, 5, INK);
// flashlight in its hand, beam sweeping right
capsule(380, 872, 420, 856, 10, CREAM);
poly([[414, 842], [448, 834], [452, 862], [418, 870]], INK);
circle(450, 848, 9, GLOW);
poly([[456, 838], [790, 760], [790, 940], [456, 860]], GLOW, 0.16);
// caught-in-the-light sparkle where beam ends
star(756, 850, 14, GLOW, 0.9);

// ---- bottom shelf extras: carrot + broccoli audience, gasping ----
poly([[648, 916], [676, 828], [704, 916]], [245, 130, 40]);
poly([[676, 828], [648, 916], [704, 916]], [255, 152, 60]);
capsule(660, 868, 692, 864, 5, [210, 100, 28]);
capsule(664, 892, 688, 888, 5, [210, 100, 28]);
poly([[676, 830], [650, 788], [672, 800], [680, 772], [694, 800], [712, 786]], GREEN);
circle(664, 850, 10, WHITE); circle(690, 850, 10, WHITE);
circle(660, 844, 4.5, INK); circle(686, 844, 4.5, INK);
ellipse(677, 874, 7, 10, INK);
// broccoli with tiny hands on cheeks
rrect(722, 872, 26, 44, 10, [150, 210, 140]);
for (const [bx, by, br] of [[712, 852, 26], [748, 838, 30], [782, 854, 24], [746, 868, 26]] as const)
  circle(bx, by, br, GREEN_D);
for (const [bx, by, br] of [[716, 848, 18], [748, 834, 21], [778, 850, 16]] as const)
  circle(bx, by, br, GREEN);
circle(736, 852, 10, WHITE); circle(762, 852, 10, WHITE);
circle(732, 846, 4.5, INK); circle(758, 846, 4.5, INK);
ellipse(749, 876, 8, 11, INK);
circle(714, 876, 11, [150, 210, 140]); circle(786, 876, 11, [150, 210, 140]);

// cold mist pooling at the bottom
for (const [mx, my, mr] of [[300, 946, 70], [470, 954, 90], [650, 946, 80], [780, 954, 60]] as const)
  ellipse(mx, my, mr, 20, WHITE, 0.35);
// frost sparkles on the walls
for (const [fx, fy] of [[258, 150], [762, 420], [262, 640], [756, 640], [300, 380]] as const)
  star(fx, fy, 9, WHITE, 0.75);
// vignette
for (let y = 0; y < H; y += 2)
  for (let x = 0; x < W; x += 2) {
    const d = Math.hypot(x - 512, y - 512) / 724;
    if (d > 0.72) {
      const a = (d - 0.72) * 0.55;
      blend(x, y, [4, 6, 20], a); blend(x + 1, y, [4, 6, 20], a);
      blend(x, y + 1, [4, 6, 20], a); blend(x + 1, y + 1, [4, 6, 20], a);
    }
  }

// ---- PNG encoder (pure, deterministic) ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 4));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 4)] = 0; // filter: none
    Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const png = encodePNG();
const outPath = existsSync("/output") ? "/output/entry.png" : "output/entry.png";
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, png);

// Read it back and verify before declaring success.
const back = readFileSync(outPath);
const sig = [137, 80, 78, 71, 13, 10, 26, 10];
if (back.length !== png.length) throw new Error(`size mismatch: wrote ${png.length}, read ${back.length}`);
if (!sig.every((b, i) => back[i] === b)) throw new Error("not a PNG: bad signature");
if (back.toString("ascii", 12, 16) !== "IHDR") throw new Error("missing IHDR");
const w = back.readUInt32BE(16), h = back.readUInt32BE(20);
if (w !== 1024 || h !== 1024) throw new Error(`bad dimensions ${w}x${h}`);
if (back.length > 1048576) throw new Error(`too big: ${back.length} bytes > 1 MiB`);
console.log(`wrote ${outPath}: PNG ${w}x${h}, ${back.length} bytes`);
