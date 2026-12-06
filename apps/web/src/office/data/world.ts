/**
 * The world: the maps, who stands on them, and where the doors go.
 *
 * Everything here is data. The page reads it once at startup and never writes
 * back, so a map can be redrawn, a character moved, or a door rerouted without
 * touching the engine in `index.html`.
 *
 * Each map is:
 *
 *   rows     the floor plan, one string per row. Every row must be the same
 *            length. A map exactly 20x20 is held whole by the square screen;
 *            anything larger scrolls, with the camera stopping at the edges.
 *   ground   the two `tiles.png` columns used for the ground and its variant,
 *            laid in a checker so a wide floor is not one flat colour.
 *   legend   which `tiles.png` column each character of `rows` draws. A
 *            character with no entry draws bare ground.
 *   solid    every character that cannot be walked through, as one string.
 *   people   who stands where, by id from `cast.ts`. What they say
 *            is in `lines.ts`.
 *   warps    doors. Stepping onto x,y moves the player to `to` at `spawn`.
 *            Put one in a wall rather than in open floor: `maps.test.mjs`
 *            checks that both tiles beside a door are solid.
 *
 * Column numbers come from `TILES` in `scripts/generate-office-assets.mjs`, in that order:
 *   0 floor      1 floor-alt   2 wall        3 shelf       4 desk
 *   5 terminal   6 build       7 couch       8 door        9 grass
 *  10 grass-alt 11 path       12 tree       13 water      14 house-wall
 *  15 window    16 roof       17 house-door 18 fence      19 sign
 *  20 flower      21 frame      22 table      23 router     24 board
 *  25 cloud       26 toolbox
 */
export const WORLD = {
  /**
   * The company the office is a projection of. A fixture, not a claim.
   *
   * Three lists, and the difference between them is the whole point (ADR 0038).
   *
   *   agencies    the 派遣元: where money aggregates. A plan is paid monthly
   *               whether anybody works or not; an API contract is paid for
   *               what was used. An agency is never a person in the office.
   *   employments  who stands in the office. One employment is one model
   *               persona, working through one agency. `persona` points at the
   *               model in the catalogue, which is where the name and the
   *               parameters come from; `face` picks a sprite row from the
   *               cast. Hiring the same model through two agencies gives two
   *               figures with one face, told apart by who pays them.
   *   equipment   contracts that are furniture: a machine, a shelf, a pipe.
   *
   * `credits` is this game's own currency in every case, not anybody's real
   * price. Real prices live in the catalogue with the date they were checked.
   */
  company: {
    name: "OpenCEO 株式会社",
    day: 1,
    credits: 12000,
    profile: [
      ["形態", "AI従業員だけの受託開発会社"],
      ["拠点", "町の北の事務所（1部屋）"],
      ["方針", "外部への副作用は承認を通してから"],
      ["実行層", "未接続（このプロトタイプは表示だけ）"],
    ],

    agencies: [
      {
        id: "claude-pro",
        ref: "agency/anthropic/claude-pro",
        billing: "monthly",
        status: "利用中",
        credits: 2000,
      },
      {
        id: "anthropic-api",
        ref: "agency/anthropic/api",
        billing: "metered",
        status: "利用中",
        credits: 4600,
      },
      {
        id: "chatgpt-plus",
        ref: "agency/openai/chatgpt-plus",
        billing: "monthly",
        status: "利用中",
        credits: 2000,
      },
      {
        id: "gemini-api",
        ref: "agency/google/api",
        billing: "metered",
        status: "停止中",
        credits: 0,
      },
    ],

    /**
     * Who is in the office, and where they stand.
     *
     * `effort` is how hard one persona is trying, not a second persona. Raising
     * it costs more and takes longer; it never adds a body.
     */
    employments: [
      {
        id: "opus-api",
        persona: "ai/anthropic/claude-opus-5",
        agency: "anthropic-api",
        role: "エンジニア",
        effort: "high",
        face: "haru",
        x: 5.5,
        y: 5.5,
        facing: "left",
      },
      {
        id: "sonnet-pro",
        persona: "ai/anthropic/claude-sonnet-5",
        agency: "claude-pro",
        role: "リサーチ",
        effort: "medium",
        face: "mina",
        x: 3.5,
        y: 2.5,
        facing: "up",
      },
      {
        id: "sonnet-api",
        persona: "ai/anthropic/claude-sonnet-5",
        agency: "anthropic-api",
        role: "オペレーション",
        effort: "medium",
        face: "kou",
        x: 11.5,
        y: 6.5,
        facing: "up",
      },
      {
        id: "haiku-api",
        persona: "ai/anthropic/claude-haiku-4-5",
        agency: "anthropic-api",
        role: "ビルド",
        effort: "low",
        face: "rio",
        x: 5.5,
        y: 8.5,
        facing: "up",
      },
      {
        id: "terra-plus",
        persona: "ai/openai/gpt-5-6-terra",
        agency: "chatgpt-plus",
        role: "パブリッシュ",
        effort: "medium",
        face: "nagi",
        x: 11.5,
        y: 17.5,
        facing: "down",
      },
    ],

    equipment: [
      { ref: "sandbox/daytona/sandbox", status: "利用中", credits: 900 },
      { ref: "sandbox/e2b/sandbox", status: "停止中", credits: 0 },
      { ref: "cloud/cloudflare/edge", status: "利用中", credits: 300 },
      { ref: "dev/github/app", status: "利用中", credits: 300 },
      { ref: "dev/temporal/workflow", status: "未契約", credits: 0 },
      { ref: "storage/s3/objects", status: "未契約", credits: 0 },
      { ref: "market/stripe/payments", status: "未契約", credits: 0 },
    ],
  },

  /**
   * Where somebody observed in Mind Atlas sits (ADR 0044).
   *
   * An overlaid office has no written employments: whoever Mind Atlas has
   * working is who is here, in the order they first started work. Each seat is
   * a walkable tile beside a piece of furniture, and the tile one step toward
   * the middle of the room is walkable too, because a busy person walks there
   * and back. More people than seats stand along `overflow`, clear of the door.
   */
  seats: [
    { x: 5.5, y: 5.5, facing: "left" },
    { x: 3.5, y: 2.5, facing: "up" },
    { x: 11.5, y: 6.5, facing: "up" },
    { x: 5.5, y: 8.5, facing: "up" },
    { x: 11.5, y: 17.5, facing: "down" },
    { x: 16.5, y: 2.5, facing: "right" },
    { x: 10.5, y: 5.5, facing: "right" },
    { x: 14.5, y: 8.5, facing: "right" },
    { x: 5.5, y: 12.5, facing: "left" },
    { x: 10.5, y: 12.5, facing: "right" },
    { x: 5.5, y: 15.5, facing: "left" },
    { x: 14.5, y: 15.5, facing: "right" },
  ],
  overflow: { y: 18.5, xs: [2.5, 4.5, 6.5, 12.5, 14.5, 16.5] },

  /** The map the office opens on. Nobody stands in it for the owner (ADR 0053). */
  start: { map: "office" },

  /**
   * The event list the office opens with.
   *
   * These are runtime events, the same kind the Control Plane emits, written
   * short: which run, whose doing it was, and what happened. The office
   * reduces them through the projection it will use for the live stream, so
   * the opening proves the same path rather than a private one.
   *
   * `run` groups them. One employment holding two runs at once is what makes
   * somebody look busy, so giving two runs to one employment here is how the
   * office opens with somebody who has their hands full.
   *
   * It is a fixture. It does not claim any work happened.
   */
  opening: [
    { run: "run_demo_0001", employment: "sonnet-pro", event: "context.read" },
    { run: "run_demo_0002", employment: "opus-api", event: "file.written" },
    {
      run: "run_demo_0003",
      employment: "sonnet-api",
      event: "command.started",
    },
    // Opus is holding a second one, so the office opens with one busy desk.
    { run: "run_demo_0004", employment: "opus-api", event: "context.read" },
    {
      run: "run_demo_0005",
      employment: "terra-plus",
      event: "artifact.produced",
    },
    {
      run: "run_demo_0006",
      employment: "haiku-api",
      event: "approval.requested",
    },
  ],
  /**
   * The owner's room, as a company starts out.
   *
   * One room, almost empty: shelves and tools along the walls, and no owner's
   * desk, PC or frame (CO-078); Mind Atlas opens from the menu. Everybody who
   * works here was
   * hired by the owner, and stands at one of the `spots` in the order they
   * were hired. Candidates for a hire wait at `candidates`, just inside the
   * door they came in through.
   */
  room: {
    // Three rows of four across the middle of the room, the first row
    // filled from the centre out (CO-008). Clear of the menu button and the
    // connection mark in the top corners, of the furniture along the side
    // walls and the tile in front of each piece, and of the row where
    // candidates wait. A straight walk from any of them to any place crosses
    // no furniture (places.test.ts).
    spots: [
      { x: 8.5, y: 5.5, facing: "down" },
      { x: 11.5, y: 5.5, facing: "down" },
      { x: 5.5, y: 5.5, facing: "down" },
      { x: 14.5, y: 5.5, facing: "down" },
      { x: 8.5, y: 8.5, facing: "down" },
      { x: 11.5, y: 8.5, facing: "down" },
      { x: 5.5, y: 8.5, facing: "down" },
      { x: 14.5, y: 8.5, facing: "down" },
      { x: 8.5, y: 14.5, facing: "down" },
      { x: 11.5, y: 14.5, facing: "down" },
      { x: 5.5, y: 14.5, facing: "down" },
      { x: 14.5, y: 14.5, facing: "down" },
    ],
    overflow: { y: 17.5, xs: [6.5, 12.5] },
    /**
     * Where an employee goes for each step their run takes (CO-004, ADR 0051).
     *
     * Each place is a piece of furniture on the map (`objects` above has one
     * per place, by the same id) and the walkable tile in front of it, where
     * the employee stands facing it. Thinking, answering, editing and waiting
     * happen at the employee's own spot.
     *
     *   shelves   reading. A path goes to the first shelf one of whose
     *             `prefixes` it starts with; a path no prefix matches goes to
     *             the same shelf every time, picked from its characters; a
     *             read with no path the room may show goes to the last shelf.
     *   terminal  a command.
     *   web       searching or fetching the web.
     *   mcp       an MCP server or plugin, by a word in its name.
     *   toolbox   any tool without a place, and any step this build does not
     *             know: the neutral place.
     */
    places: {
      shelves: [
        {
          id: "shelf-brief",
          label: "社員の資料",
          prefixes: ["CLAUDE.md", "AGENTS.md", "CONSTITUTION.md", "memory/"],
          x: 2.5,
          y: 4.5,
          facing: "left",
        },
        {
          id: "shelf-docs",
          label: "文書",
          prefixes: ["docs/", "README", "TASKS", "tasks/"],
          x: 2.5,
          y: 5.5,
          facing: "left",
        },
        {
          id: "shelf-code",
          label: "コード",
          prefixes: ["src/", "apps/", "packages/", "lib/", "scripts/"],
          x: 2.5,
          y: 6.5,
          facing: "left",
        },
        {
          id: "shelf-other",
          label: "そのほか",
          prefixes: [],
          x: 2.5,
          y: 7.5,
          facing: "left",
        },
      ],
      terminal: {
        id: "terminal",
        label: "端末",
        x: 17.5,
        y: 4.5,
        facing: "right",
      },
      web: {
        id: "web",
        label: "ネットの机",
        x: 17.5,
        y: 6.5,
        facing: "right",
      },
      mcp: [
        {
          // Mind Atlas is on the desk's PC (ADR 0059): an employee reading or
          // writing the owner's notebook walks there.
          id: "pc",
          label: "机の PC（Mind Atlas）",
          // Each employee's own desk PC (ADR 0059, ADR 0078); no furniture
          // of its own since the room's PC went (CO-078).
          atDesk: true,
          servers: ["mind_atlas", "mind-atlas", "atlas"],
          x: 10.5,
          y: 3.5,
          facing: "up",
        },
        {
          id: "chat",
          label: "伝言板",
          servers: ["slack", "discord", "teams", "chat", "mail"],
          x: 17.5,
          y: 8.5,
          facing: "right",
        },
        {
          id: "cloud",
          label: "クラウドの棚",
          servers: ["drive", "dropbox", "onedrive", "s3", "storage"],
          x: 17.5,
          y: 10.5,
          facing: "right",
        },
      ],
      toolbox: {
        id: "toolbox",
        label: "道具箱",
        x: 2.5,
        y: 9.5,
        facing: "left",
      },
    },
    // The nap beds in the corner: one sleeper on each, in order (ADR 0076).
    beds: [
      { x: 1.5, y: 14.5 },
      { x: 1.5, y: 16.5 },
      { x: 1.5, y: 18.5 },
    ],
    // Far enough apart that four names side by side do not overlap.
    candidates: [
      { x: 3.5, y: 11.5, facing: "up" },
      { x: 7.5, y: 11.5, facing: "up" },
      { x: 12.5, y: 11.5, facing: "up" },
      { x: 16.5, y: 11.5, facing: "up" },
    ],
  },
  maps: {
    office: {
      name: "オフィス",
      // Square, so the whole room is held by the square screen at once.
      rows: [
        // No frame, owner's desk or Mind Atlas PC (CO-078): the owner opens
        // Mind Atlas from the menu.
        "####################",
        "#..................#",
        "#..................#",
        "#..................#",
        "#B................T#",
        "#B.................#",
        "#B................N#",
        "#B.................#",
        "#.................M#",
        "#X.................#",
        "#.................C#",
        "#..................#",
        "#..................#",
        "#..................#",
        "#Z.................#",
        "#..................#",
        "#Z.................#",
        "#..................#",
        "#Z.................#",
        "#########O##########",
      ],
      ground: [0, 1],
      legend: {
        "#": 2,
        F: 21,
        K: 22,
        D: 4,
        O: 8,
        B: 3,
        T: 5,
        N: 23,
        M: 24,
        C: 25,
        X: 26,
        Z: 27,
        // An employee's own desk, sideways (ADR 0080): seat on its west (E)
        // or east (W) side.
        E: 28,
        W: 29,
      },
      solid: "#FKDBTNMCXZEW",
      scrolls: false,
      outside: "#0b0a10",
      /**
       * Things you can walk up to and use. `x`, `y` is the tile the thing is
       * on; you use it by standing next to it and facing it.
       */
      objects: [
        // The places of `room.places`, so the owner can walk up to one and
        // be told what it is for.
        { id: "shelf-brief", x: 1, y: 4, label: "本棚（社員の資料）" },
        { id: "shelf-docs", x: 1, y: 5, label: "本棚（文書）" },
        { id: "shelf-code", x: 1, y: 6, label: "本棚（コード）" },
        { id: "shelf-other", x: 1, y: 7, label: "本棚（そのほか）" },
        { id: "terminal", x: 18, y: 4, label: "端末" },
        { id: "web", x: 18, y: 6, label: "ネットの机" },
        { id: "chat", x: 18, y: 8, label: "伝言板" },
        { id: "cloud", x: 18, y: 10, label: "クラウドの棚" },
        { id: "toolbox", x: 1, y: 9, label: "道具箱" },
        // Where a plan employee naps while their plan is used up (ADR 0076).
        { id: "bed", x: 1, y: 14, label: "仮眠ベッド" },
        { id: "bed", x: 1, y: 16, label: "仮眠ベッド" },
        { id: "bed", x: 1, y: 18, label: "仮眠ベッド" },
        // Where candidates come in. Nobody walks out through it any more
        // (ADR 0053), so the warp below it is no longer followed.
        { id: "door", x: 9, y: 19, label: "入口のドア" },
      ],
      // Nobody is named here. Who stands in the office is whoever the company
      // employs, because the office shows who the owner is paying (ADR 0038).
      people: [],
      warps: [
        {
          x: 9,
          y: 19,
          to: "town",
          spawn: { x: 6.5, y: 5.5 },
          face: "down",
          label: "外に出る",
        },
      ],
    },

    town: {
      name: "町（事務所の外）",
      // Wider and taller than the screen, so this one scrolls.
      rows: [
        "TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT",
        "T..............................T",
        "T..RRRRRR.........~~~~~~~......T",
        "T..RRRRRR.........~~~~~~~~.....T",
        "T..WwWOWw.........~~~~~~~......T",
        "T.....-............~~~~........T",
        "T.....-........................T",
        "T..f..-...f.............RRRRRR.T",
        "T.....-.................RRRRRR.T",
        "T.....-.................WwWdWw.T",
        "T.....-....................-...T",
        "T.....-....................-...T",
        "T.....----------------------...T",
        "T.....-........................T",
        "T.....-...f.........f..........T",
        "T.....-........................T",
        "TRRRRR-...........FFFFFFFF.....T",
        "TRRRRR-...........F....f.F.....T",
        "TWwdWw-...........F.f....F.....T",
        "T.....-...........FFF.FFFF.....T",
        "T.....-........................T",
        "T.....-...f...............f....T",
        "T.....-........................T",
        "T..TTT-..TTT.......TTT...TTT...T",
        "T.....-S.......................T",
        "TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT",
      ],
      ground: [9, 10],
      legend: {
        "-": 11,
        T: 12,
        "~": 13,
        W: 14,
        w: 15,
        R: 16,
        d: 17,
        O: 17,
        F: 18,
        S: 19,
        f: 20,
      },
      solid: "T~WwRdFS",
      scrolls: true,
      outside: "#1b2a18",
      objects: [] as { id: string; x: number; y: number; label: string }[],
      people: [
        { id: "saki", x: 8.5, y: 13.5, face: "down" },
        { id: "gen", x: 28.5, y: 10.5, face: "left" },
        { id: "mio", x: 22.5, y: 17.5, face: "down" },
        { id: "touji", x: 4.5, y: 20.5, face: "right" },
      ],
      warps: [
        {
          x: 6,
          y: 4,
          to: "office",
          spawn: { x: 9.5, y: 18.5 },
          face: "up",
          label: "OpenCEO 事務所",
        },
      ],
    },
  },
};
