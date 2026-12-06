/**
 * The cast.
 *
 * One entry per character, and the order is the row order of
 * `assets/characters.png`: entry 0 is drawn from row 0. Both the page and
 * `generate-assets.mjs` read this file, so adding somebody here and running
 *
 *   node scripts/generate-office-assets.mjs --force
 *
 * paints them a row and the page picks it up with no code change. Editing the
 * PNG by hand instead is equally supported — the sheet is the artwork, and this
 * file only says which row belongs to whom. `palette` is used to repaint the
 * sheet, and by the page when a sheet fails to load.
 *
 * Removing or reordering entries moves everybody after them to a different row,
 * so append when you can.
 */
import {
  LOOK_STOCK,
  lookRecipe,
  type EyeStyle,
  type HairStyle,
} from "./looks.ts";

/** One character: who they are, their colours, and how they are drawn. */
export interface CastMember {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly palette: {
    readonly skin: string;
    readonly hair: string;
    readonly shirt: string;
  };
  /** Hair and eyes, for the looks made from combinations (ADR 0072). */
  readonly style?: HairStyle;
  readonly eyes?: EyeStyle;
}

const HAND_MADE: readonly CastMember[] = [
  {
    id: "player",
    name: "あなた",
    role: "経営者",
    palette: { skin: "#f2d3b3", hair: "#e8e6f0", shirt: "#f2c14e" },
  },
  {
    id: "mina",
    name: "ミナ",
    role: "リサーチ",
    palette: { skin: "#e8bfa0", hair: "#3a2a4a", shirt: "#7f6ad1" },
  },
  {
    id: "haru",
    name: "ハル",
    role: "エンジニア",
    palette: { skin: "#f0cdb0", hair: "#22303f", shirt: "#3fd7a6" },
  },
  {
    id: "kou",
    name: "コウ",
    role: "オペレーション",
    palette: { skin: "#d8a980", hair: "#5a3a22", shirt: "#5fa8e0" },
  },
  {
    id: "rio",
    name: "リオ",
    role: "ビルド",
    palette: { skin: "#ecc4a4", hair: "#8a3b3b", shirt: "#e0925f" },
  },
  {
    id: "nagi",
    name: "ナギ",
    role: "パブリッシュ",
    palette: { skin: "#e2b898", hair: "#2b2b3a", shirt: "#d16a9a" },
  },
  {
    id: "saki",
    name: "サキ",
    role: "町の人",
    palette: { skin: "#eec6a6", hair: "#c06a3a", shirt: "#e8e0f0" },
  },
  {
    id: "gen",
    name: "ゲン",
    role: "大工",
    palette: { skin: "#c99a72", hair: "#3a3a48", shirt: "#4a7a9c" },
  },
  {
    id: "mio",
    name: "ミオ",
    role: "こども",
    palette: { skin: "#f0cfb4", hair: "#6a4a2a", shirt: "#8fd15f" },
  },
  {
    id: "touji",
    name: "トウジ",
    role: "隣の家の人",
    palette: { skin: "#d6ab84", hair: "#8a8a98", shirt: "#a0637f" },
  },
  // Looks a newly hired employee can arrive with. The name on the sheet is a
  // placeholder: an employee's real name is the one the owner gives them, and
  // a look says nothing about which model or contract is behind it.
  {
    id: "look-a",
    name: "（見た目A）",
    role: "社員",
    palette: { skin: "#f1cdb0", hair: "#1f1f2b", shirt: "#e05f5f" },
  },
  {
    id: "look-b",
    name: "（見た目B）",
    role: "社員",
    palette: { skin: "#e3b693", hair: "#d9b45a", shirt: "#4f8fdc" },
  },
  {
    id: "look-c",
    name: "（見た目C）",
    role: "社員",
    palette: { skin: "#c9946c", hair: "#2f2219", shirt: "#f0c95a" },
  },
  {
    id: "look-d",
    name: "（見た目D）",
    role: "社員",
    palette: { skin: "#f4d6bd", hair: "#7a4ab0", shirt: "#5fc08a" },
  },
  {
    id: "look-e",
    name: "（見た目E）",
    role: "社員",
    palette: { skin: "#dcae88", hair: "#c4c4d0", shirt: "#8a5fd1" },
  },
  {
    id: "look-f",
    name: "（見た目F）",
    role: "社員",
    palette: { skin: "#eac2a0", hair: "#a3482f", shirt: "#3fb8c8" },
  },
  {
    id: "look-g",
    name: "（見た目G）",
    role: "社員",
    palette: { skin: "#b9845e", hair: "#151520", shirt: "#e8e8ee" },
  },
  {
    id: "look-h",
    name: "（見た目H）",
    role: "社員",
    palette: { skin: "#f0c8a8", hair: "#4a6a2a", shirt: "#d97a3a" },
  },
];

/**
 * Everybody, hand-made first and then the stock of combined looks, which a
 * new hire is drawn from. Appended, so nobody's row moves.
 */
export const CAST: readonly CastMember[] = [
  ...HAND_MADE,
  ...LOOK_STOCK.map((id): CastMember => {
    const recipe = lookRecipe(id);
    if (!recipe) throw new Error(`not a look: ${id}`);
    return {
      id,
      name: "（見た目）",
      role: "社員",
      palette: recipe.palette,
      style: recipe.style,
      eyes: recipe.eyes,
    };
  }),
];
