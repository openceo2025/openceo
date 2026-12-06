# 0055. 日本語やスペースを含むファイル名も、本棚へ届ける

- Status: Accepted
- Date: 2026-10-10
- Relates to: [0051](0051-employees-go-where-their-tools-are.md)、[0050](0050-recorded-bridge.md)
- Supersedes: none

## Context

社員がファイルを読むと、そのパスで本棚が決まります（ADR 0051）。パスは `agent.observed` の `path` で運ばれ、型は `ProjectRelativePath` です。この型は英数字と `._-` しか許さないため、`野菜カード/ルール.md` や `meeting notes.md` のようなファイルを読むと、パスは `null` になり、いつも最後の本棚（そのほか）へ行っていました（CO-010）。

所有者のプロジェクトのファイル名は日本語が普通です。一方で `ProjectRelativePath` は `file.written` や `command.started` など他のイベントでも使われていて、`agent.observed` の `payload` は `additionalProperties: false` です。型を広げると、公開済みの schema で検証している読み手が、新しい値を拒否します（INV-013）。

## Decision

### 1. 新しいパス型 `WorkspacePath`

`packages/contracts/src/schema/primitives.ts` に `WorkspacePath` を足します。`ProjectRelativePath` は変えません。

- 許すもの: どの文字体系の文字も、セグメントの途中のスペースも。
- 拒否し続けるもの: 絶対パス、ドライブ文字、バックスラッシュ、空のセグメント、`..`。
- 新たに拒否するもの: 制御文字、双方向・ゼロ幅の書式文字（`U+200B`〜`U+200F`、`U+2028`〜`U+202E`、`U+2060`〜`U+206F`、`U+FEFF`）、`:*?"<>|`、セグメントの両端のスペース。名前の見た目を偽れる文字と、シェルや Windows で意味を持つ文字です。
- パターンは `\u` のエスケープだけで書きます。Unicode フラグの有無で意味が変わらないようにするためです（TypeBox はフラグなし、Ajv などはフラグありで正規表現を作ります）。

### 2. 新しいイベント `agent.stepped`

`agent.stepped`（schema version 1）を登録します。中身は `agent.observed` と同じで、`path` だけが `Nullable(WorkspacePath)` です。

- 会社のサーバー（`StepTranslation`）は、これからは `agent.stepped` を出します。
- `agent.observed` は登録したまま残します。web は両方を同じように読みます。
- `agent.stepped` を知らない古い読み手は、知らない event type として道具箱（中立の場所）に落とします。拒否する値を渡されることはありません。

### 3. 作業場所の中のパスは、契約の規則で残す

`packages/integrations/company/src/redact.ts` の `relativeInside` は、ファイル名の判定に契約の `WorkspacePath` をそのまま使います。規則は1か所だけにあり、統合が残したパスは必ず `agent.stepped` の検証に通ります。録画（ADR 0050）に残るパスも同じ規則です。

## Consequences

- 日本語やスペースのファイル名でも、本棚が決まります。どの本棚かは ADR 0051 の規則のままです。`prefixes` に合わないパスは、パスの文字から決まる本棚へ行くので、そのほかの本棚になることもあります（`野菜カード/ルール.md` はそのほかです）。特定のフォルダを特定の本棚に置きたいときは、`WORLD.room.places` の `prefixes` に足します。
- 作業場所の外のパスは、これまでどおり残りません。
- event type が1つ増えました。`agent.observed` を出す producer はこのリポジトリにはもうありません。消すかどうかは、記録されたイベントの扱いと合わせて別に決めます。

## Alternatives considered

- **`ProjectRelativePath` を広げる。** `file.written` など他のイベントの読み手まで、拒否する値を受け取ることになります。
- **`agent.observed` の `path` だけを広げる。** 公開済みの `agent.observed` の schema で検証する読み手が拒否します。
- **日本語のパスをローマ字やハッシュに変える。** 所有者が本棚を `prefixes` で決められなくなります。

## Verification

- `pnpm --filter @openceo/contracts run test`: `WorkspacePath` が日本語・スペースを許し、`..`、絶対パス、書式文字、`:*?"<>|`、両端のスペースを拒否すること。Unicode フラグの有無で結果が同じこと。`agent.stepped` の例が schema を満たすこと。
- `pnpm --filter @openceo/integration-company run test`: 作業場所の中の `野菜カード\ルール メモ.md` を読むと、そのパスが `agent.stepped` に残り、作業場所の外の日本語パスは残らないこと。
- `pnpm --filter @openceo/web run test`: `agent.stepped` の日本語パスで社員が本棚へ行き、`docs/会議 メモ.md` は文書の本棚へ行くこと。`agent.observed` も今までどおり読めること。
