/**
 * 図鑑 — the catalogue of everything the company can contract.
 *
 * 分類 → 提供元 → 項目 の3段で、項目を選ぶとパラメータ画面になります。
 * `world.ts` は `"分類/提供元/項目"` の形で、契約中のサービスを、ここへ参照
 * しています。
 *
 * ## AIモデルはここに書かない（ADR 0158）
 *
 * 図鑑の「AIモデル」は、社員のモデルを選ぶ画面と同じ、Mind Atlas のブリッジ
 * の一覧から、開くたびに作ります（`engine/screens.ts`）。モデル名をここに
 * 手で書くと、モデルが出るたびに古くなるからです。ここに残すのは、派遣元
 * （契約の枠）の説明と、サービスです。モデルの料金は
 * `packages/domain/src/model-rates.ts` の料金表にあるものだけ出します。
 *
 * ## 2種類の数値がある（重要）
 *
 * - **facts**: 実際に確認した事実です。各項目の `checked` が確認日、
 *   `source` が確認先です。確認できていない値は `null` にしてあり、画面には
 *   「未確認」と出ます。料金・上限は改定されるので、推測で埋めていません。
 * - **stats**: **この作品の独自評価**です。ベンチマークの転記ではありません。
 *   各社の公開している位置づけ（最上位／バランス／高速・低コスト）をもとに
 *   0〜100 で付けた、ゲーム内の数字です。画面にもそう表示します。
 *   自由に調整してください。使える軸は下の `scales` にあります。
 *
 * ## 見た目
 *
 * `sprite` が図鑑のドット絵です。`form` が形、`colors` が主色と差し色、
 * `eyes` が目の数、`mark` が模様。`scripts/generate-office-assets.mjs` がこの指定から
 * `public/office/catalogue.png` を描き、並び順はこのファイルの並び順そのものです。
 * 変えたら `node scripts/generate-office-assets.mjs --force` を実行します。
 *
 * 確認日 2026-08-15。派遣元もサービスも、各社の公式ドキュメントと価格ページを
 * 直接見て埋めました。公式に載っていなかったものだけ、リリース追跡サイトや集計
 * サイトを出典にしてあり、その場合は facts の「備考」にそう書いています。
 * 料金は改定されます。使う前に `source` を開いて、`checked` を更新してください。
 */
export const CATALOGUE = {
  unknown: "未確認",

  /**
   * パラメータの軸。分類ごとにどの軸を使うかを `scales` で選びます。
   * 追加したい軸はここに足せば、画面のバーもそのまま増えます。
   */
  scales: {
    agency: [
      { id: "capacity", label: "使える量" },
      { id: "predictability", label: "請求の読みやすさ" },
      { id: "freedom", label: "自由度" },
      { id: "setup", label: "始めやすさ" },
      { id: "thrift", label: "費用対効果" },
    ],
    service: [
      { id: "speed", label: "速さ" },
      { id: "isolation", label: "隔離・安全" },
      { id: "scale", label: "規模" },
      { id: "ops", label: "運用のしやすさ" },
      { id: "thrift", label: "費用対効果" },
    ],
  },

  categories: [
    // -------------------------------------------------------------- 派遣元
    {
      id: "agency",
      name: "派遣元（契約の枠）",
      scales: "agency",
      note: "AI従業員が所属する枠。お金はここに集約されます。オフィスには人として立ちません。",
      providers: [
        {
          id: "anthropic",
          name: "Anthropic",
          note: "Claude の枠。定額のプランと、使った分だけ払う API 契約がある。",
          entries: [
            {
              id: "claude-pro",
              name: "Claude Pro",
              kind: "定額プラン",
              note: "個人向けの定額枠。Claude Code もこの枠に含まれる。使用量の上限があり、超えると待つことになる。",
              released: null,
              checked: "2026-08-23",
              source: "https://claude.com/pricing",
              facts: [
                ["料金", "$20 / 月（年払いなら $17 / 月）"],
                ["支払い方", "定額"],
                [
                  "含むもの",
                  "Claude Code、Claude Cowork、Claude Design、Research",
                ],
                ["使用量", "上限あり。具体的な回数は公表されていない"],
                ["座席", "1人"],
              ],
              stats: {
                capacity: 45,
                predictability: 95,
                freedom: 40,
                setup: 95,
                thrift: 80,
              },
              sprite: {
                form: "cube",
                colors: ["#d97757", "#e8e0f0"],
                eyes: 1,
                mark: "ring",
              },
            },
            {
              id: "claude-max",
              name: "Claude Max",
              kind: "定額プラン",
              note: "Pro の 5倍 または 20倍の枠。長時間まわす日が続くならこちら。",
              released: null,
              checked: "2026-08-23",
              source: "https://claude.com/pricing",
              facts: [
                ["料金", "$100 / 月から"],
                ["支払い方", "定額"],
                ["使用量", "Pro の 5倍 または 20倍"],
                ["含むもの", "Pro のすべて、出力上限の引き上げ、優先接続"],
                ["座席", "1人"],
              ],
              stats: {
                capacity: 80,
                predictability: 92,
                freedom: 45,
                setup: 92,
                thrift: 60,
              },
              sprite: {
                form: "tower",
                colors: ["#d97757", "#f2c14e"],
                eyes: 2,
                mark: "spark",
              },
            },
            {
              id: "claude-team",
              name: "Claude Team",
              kind: "定額プラン（複数席）",
              note: "席を並べる枠。請求がひとつにまとまる。",
              released: null,
              checked: "2026-08-23",
              source: "https://claude.com/pricing",
              facts: [
                [
                  "料金",
                  "標準席 $25 / 月（年払い $20）、上位席 $125 / 月（年払い $100）",
                ],
                ["支払い方", "定額・席数ぶん"],
                ["含むもの", "SSO、管理機能、請求の一本化"],
                ["使用量", "上限あり"],
                ["座席", "複数"],
              ],
              stats: {
                capacity: 70,
                predictability: 90,
                freedom: 45,
                setup: 80,
                thrift: 65,
              },
              sprite: {
                form: "cube",
                colors: ["#c9694a", "#8fd15f"],
                eyes: 3,
                mark: "cross",
              },
            },
            {
              id: "api",
              name: "Anthropic API",
              kind: "従量課金",
              note: "使ったトークンぶんだけ払う枠。どのモデルをどれだけ動かすかは自由で、そのぶん請求は動く。",
              released: null,
              checked: "2026-08-23",
              source:
                "https://platform.claude.com/docs/en/about-claude/pricing",
              facts: [
                [
                  "料金",
                  "モデルごとのトークン単価。図鑑の各モデルの項目に載っている",
                ],
                ["支払い方", "従量課金"],
                ["上限", "レート制限はあるが、定額枠のような使用量上限はない"],
                ["割引", "Batch API と prompt caching で下がる"],
                ["座席", "なし。APIキー単位"],
              ],
              stats: {
                capacity: 95,
                predictability: 30,
                freedom: 95,
                setup: 60,
                thrift: 55,
              },
              sprite: {
                form: "ring",
                colors: ["#d97757", "#3fd7a6"],
                eyes: 2,
                mark: "wave",
              },
            },
          ],
        },
        {
          id: "openai",
          name: "OpenAI",
          note: "ChatGPT の枠。Codex はどのプランにも含まれ、枠の大きさが違う。",
          entries: [
            {
              id: "chatgpt-plus",
              name: "ChatGPT Plus",
              kind: "定額プラン",
              note: "個人向けの定額枠。5時間ごとの窓で使える回数が決まっている。",
              released: null,
              checked: "2026-08-23",
              source: "https://learn.chatgpt.com/docs/pricing",
              facts: [
                ["料金", "$20 / 月"],
                ["支払い方", "定額"],
                [
                  "使用量",
                  "5時間の窓ごとに Sol 10〜100・Terra 25〜200・Luna 250〜2,000",
                ],
                ["含むもの", "Codex、GPT-5.6 系"],
                ["超過", "追加クレジットを買える"],
              ],
              stats: {
                capacity: 50,
                predictability: 90,
                freedom: 40,
                setup: 95,
                thrift: 80,
              },
              sprite: {
                form: "cube",
                colors: ["#3fb28f", "#e8e0f0"],
                eyes: 1,
                mark: "dot",
              },
            },
            {
              id: "chatgpt-go",
              name: "ChatGPT Go",
              kind: "定額プラン",
              note: "軽い作業向けの安い枠。",
              released: null,
              checked: "2026-08-23",
              source: "https://learn.chatgpt.com/docs/pricing",
              facts: [
                ["料金", "$8 / 月"],
                ["支払い方", "定額"],
                ["使用量", "公表されている具体的な回数はない"],
                ["含むもの", "Codex"],
                ["座席", "1人"],
              ],
              stats: {
                capacity: 25,
                predictability: 92,
                freedom: 30,
                setup: 95,
                thrift: 90,
              },
              sprite: {
                form: "drop",
                colors: ["#3fb28f", "#f7d16b"],
                eyes: 1,
                mark: "dot",
              },
            },
            {
              id: "chatgpt-pro",
              name: "ChatGPT Pro",
              kind: "定額プラン",
              note: "Plus の 5倍 または 20倍。研究プレビューのモデルにも触れる。",
              released: null,
              checked: "2026-08-23",
              source: "https://learn.chatgpt.com/docs/pricing",
              facts: [
                ["料金", "$100 / 月から"],
                ["支払い方", "定額"],
                ["使用量", "Plus の 5倍 または 20倍"],
                ["含むもの", "GPT-5.3-Codex-Spark（研究プレビュー）"],
                ["座席", "1人"],
              ],
              stats: {
                capacity: 85,
                predictability: 88,
                freedom: 50,
                setup: 92,
                thrift: 55,
              },
              sprite: {
                form: "tower",
                colors: ["#3fb28f", "#f2c14e"],
                eyes: 2,
                mark: "spark",
              },
            },
            {
              id: "api",
              name: "OpenAI API",
              kind: "従量課金",
              note: "トークン単価で払う枠。モデルの単価は図鑑の各項目にある。",
              released: null,
              checked: "2026-08-23",
              source: "https://developers.openai.com/api/docs/models",
              facts: [
                ["料金", "モデルごとのトークン単価"],
                ["支払い方", "従量課金"],
                ["上限", "レート制限のみ"],
                ["含むもの", "GPT-5.6 系、画像・音声のモデル"],
                ["座席", "なし。APIキー単位"],
              ],
              stats: {
                capacity: 95,
                predictability: 30,
                freedom: 95,
                setup: 60,
                thrift: 55,
              },
              sprite: {
                form: "ring",
                colors: ["#3fb28f", "#5fa8e0"],
                eyes: 2,
                mark: "wave",
              },
            },
          ],
        },
        {
          id: "google",
          name: "Google",
          note: "Gemini の枠。無料枠があるのはここだけ。",
          entries: [
            {
              id: "api",
              name: "Gemini API",
              kind: "従量課金（無料枠あり）",
              note: "無料枠のあるモデルが多く、試すだけなら元手が要らない。",
              released: null,
              checked: "2026-08-23",
              source: "https://ai.google.dev/gemini-api/docs/pricing",
              facts: [
                ["料金", "モデルごとのトークン単価"],
                ["支払い方", "従量課金"],
                ["無料枠", "多くのモデルにあり"],
                ["上限", "無料枠はレート制限が厳しい"],
                ["座席", "なし。APIキー単位"],
              ],
              stats: {
                capacity: 90,
                predictability: 35,
                freedom: 90,
                setup: 70,
                thrift: 92,
              },
              sprite: {
                form: "ring",
                colors: ["#6a8fe8", "#8fd15f"],
                eyes: 2,
                mark: "dot",
              },
            },
          ],
        },
      ],
    },

    // ------------------------------------------------- サンドボックス・実行
    {
      id: "sandbox",
      name: "サンドボックス・実行環境",
      scales: "service",
      note: "run ごとに隔離した作業場所。AI従業員が実際にコードを動かす場所です。",
      providers: [
        {
          id: "daytona",
          name: "Daytona",
          note: "開発環境をAPIで作る。立ち上がりの速さと、自前運用できる版があるのが特徴。",
          entries: [
            {
              id: "sandbox",
              name: "Daytona Sandbox",
              kind: "開発サンドボックス",
              note: "冷えた状態からの起動が速い。GPU 付きと自己ホストの選択肢がある。隔離方式と起動時間は比較記事 (amux.io) の記述で、公式では未確認。",
              released: null,
              checked: "2026-08-15",
              source: "https://www.daytona.io/pricing",
              facts: [
                ["無料枠", "$200 分のコンピュート（カード登録不要）"],
                ["料金", "$0.0858 / vCPU時（Windows OS の表示）"],
                ["ストレージ", "最初の 5 GiB 無料、以降 $0.0858 / GiB"],
                [
                  "スタートアップ支援",
                  "条件を満たすと最大 $50,000 のクレジット",
                ],
                ["同時実行数", null],
              ],
              stats: {
                speed: 92,
                isolation: 80,
                scale: 75,
                ops: 85,
                thrift: 75,
              },
              sprite: {
                form: "cube",
                colors: ["#7f6ad1", "#f2c14e"],
                eyes: 2,
                mark: "ring",
              },
            },
          ],
        },
        {
          id: "e2b",
          name: "E2B",
          note: "AIエージェント専用のサンドボックス。Firecracker のマイクロVMで隔離すると比較記事は伝える。",
          entries: [
            {
              id: "sandbox",
              name: "E2B Sandbox",
              kind: "エージェント用サンドボックス",
              note: "SDK の出来が良く、すぐ載せられる。セッション上限が段によって変わる。",
              released: null,
              checked: "2026-08-15",
              source: "https://e2b.dev/pricing",
              facts: [
                [
                  "無料枠",
                  "Hobby: $100 分クレジット・同時20・セッション1時間まで",
                ],
                [
                  "有料",
                  "Pro: $150 / 月・同時100（最大1,100まで購入可）・24時間まで",
                ],
                ["CPU", "$0.000014/秒（1 vCPU）〜 $0.000112/秒（8 vCPU）"],
                ["RAM", "$0.0000045 / GiB / 秒"],
                ["ストレージ", "Hobby 10 GiB / Pro 20 GiB まで無料"],
              ],
              stats: {
                speed: 85,
                isolation: 92,
                scale: 78,
                ops: 90,
                thrift: 70,
              },
              sprite: {
                form: "cube",
                colors: ["#e0925f", "#e8e0f0"],
                eyes: 2,
                mark: "cross",
              },
            },
          ],
        },
        {
          id: "modal",
          name: "Modal",
          note: "GPU を伴う実行に強い。使った秒だけ払う造り。",
          entries: [
            {
              id: "sandbox",
              name: "Modal Sandbox",
              kind: "GPU付き実行環境",
              note: "遊んでいる時間には課金しないと明言している。GPU の単価まで公開されている。",
              released: null,
              checked: "2026-08-15",
              source: "https://modal.com/pricing",
              facts: [
                ["無料枠", "Starter: $30 / 月のクレジット"],
                ["有料", "Team: $250 + 従量 / 月（$100 / 月のクレジット）"],
                ["CPU", "$0.0000131 / コア / 秒（最小 0.125 コア）"],
                ["メモリ", "$0.00000222 / GiB / 秒"],
                [
                  "GPU",
                  "H100 SXM5 $0.001097/秒・A100 80GB $0.000694/秒・T4 $0.000164/秒",
                ],
                ["ボリューム", "$0.09 / GiB / 月（1 TiB まで無料）"],
              ],
              stats: {
                speed: 80,
                isolation: 78,
                scale: 96,
                ops: 82,
                thrift: 65,
              },
              sprite: {
                form: "tower",
                colors: ["#3fd7a6", "#1d1a28"],
                eyes: 2,
                mark: "spark",
              },
            },
          ],
        },
        {
          id: "flyio",
          name: "Fly.io",
          note: "小さなVMを世界中の拠点で起こす。止めている間の課金が別立てになっている。",
          entries: [
            {
              id: "machines",
              name: "Fly Machines",
              kind: "マイクロVM",
              note: "月額に直した表示が出ているので見積もりやすい。予約すると4割引。",
              released: null,
              checked: "2026-08-15",
              source: "https://fly.io/docs/about/pricing/",
              facts: [
                [
                  "最小構成",
                  "shared-cpu-1x 256MB: $2.02 / 月（$0.00000078 / 秒）",
                ],
                [
                  "中位",
                  "shared-cpu-4x 1GB: $8.08 / 月・performance-1x 2GB: $32.19 / 月",
                ],
                ["追加RAM", "約 $5 / GB / 30日（地域による）"],
                [
                  "ボリューム",
                  "$0.15 / GB / 月・スナップショット $0.08（毎月10GB無料）",
                ],
                [
                  "外向き転送",
                  "$0.02 / GB（北米・欧州）〜 $0.12 / GB（アフリカ・インド）",
                ],
                ["停止中", "rootfs 1GB を30日止めて $0.15"],
              ],
              stats: {
                speed: 94,
                isolation: 90,
                scale: 82,
                ops: 74,
                thrift: 78,
              },
              sprite: {
                form: "star",
                colors: ["#a05fd1", "#f7d16b"],
                eyes: 1,
                mark: "wave",
              },
            },
          ],
        },
      ],
    },

    // -------------------------------------------------------- クラウド基盤
    {
      id: "cloud",
      name: "クラウド基盤",
      scales: "service",
      note: "計算資源と配信。サンドボックスの下で動いている層です。",
      providers: [
        {
          id: "aws",
          name: "Amazon Web Services",
          note: "計算・保管・モデル配信までひと通り。Claude も Amazon Bedrock 経由で使える。",
          entries: [
            {
              id: "compute",
              name: "EC2 コンピュート",
              kind: "サーバー・実行基盤",
              note: "ビルドと実行の土台。単価はインスタンス種別と地域で変わるので、ここには入れていない。",
              released: null,
              checked: "2026-08-15",
              source: "https://aws.amazon.com/ec2/pricing/on-demand/",
              facts: [
                ["課金単位", "Linux はオンデマンドで秒課金（最低60秒）"],
                ["料金", null],
                ["地域", null],
                ["SLA", null],
                [
                  "備考",
                  "種別ごとの単価は公式ページの表・料金計算ツールで確認",
                ],
              ],
              stats: {
                speed: 72,
                isolation: 85,
                scale: 98,
                ops: 62,
                thrift: 55,
              },
              sprite: {
                form: "tower",
                colors: ["#e8963f", "#2b2b3a"],
                eyes: 2,
                mark: "cross",
              },
            },
          ],
        },
        {
          id: "cloudflare",
          name: "Cloudflare",
          note: "端の方で動かして配る層。公開した成果物の配信先。転送量を取らないのが効く。",
          entries: [
            {
              id: "edge",
              name: "Workers / Pages",
              kind: "エッジ実行・配信",
              note: "Pages Functions も Workers として課金される。無料枠だけでも試作は回る。",
              released: null,
              checked: "2026-08-15",
              source:
                "https://developers.cloudflare.com/workers/platform/pricing/",
              facts: [
                ["無料枠", "10万リクエスト/日・1呼び出しあたり CPU 10ms"],
                ["有料", "最低 $5 / 月"],
                ["リクエスト", "1,000万/月込み、超過 $0.30 / 100万"],
                ["CPU時間", "3,000万ms/月込み、超過 $0.02 / 100万ms"],
                ["転送量", "有料プランは課金なし"],
                ["実行時間上限", "1呼び出し 5分（既定30秒）"],
              ],
              stats: {
                speed: 95,
                isolation: 70,
                scale: 92,
                ops: 84,
                thrift: 90,
              },
              sprite: {
                form: "ring",
                colors: ["#f2a03c", "#e8e0f0"],
                eyes: 2,
                mark: "wave",
              },
            },
          ],
        },
        {
          id: "vercel",
          name: "Vercel",
          note: "前面のアプリを置く先。ブランチごとのプレビューが標準で付く。",
          entries: [
            {
              id: "hosting",
              name: "Vercel ホスティング",
              kind: "アプリ配信",
              note: "Hobby は上限で止まる造りで、追加購入ができない。Pro から従量。",
              released: null,
              checked: "2026-08-15",
              source: "https://vercel.com/pricing",
              facts: [
                [
                  "無料枠",
                  "Hobby: エッジ100万req・転送100GB・関数100万回・CPU 4時間（各月）",
                ],
                ["有料", "Pro: $20 / 席 / 月（$20 分のクレジット付き）"],
                ["込み", "エッジ1,000万req・転送1TB（各月）"],
                [
                  "超過",
                  "リクエスト $2 / 100万・転送 $0.15 / GB・関数 $0.60 / 100万〜",
                ],
                ["CPU", "$0.128 / 時〜（4時間超過分）"],
              ],
              stats: {
                speed: 88,
                isolation: 60,
                scale: 80,
                ops: 92,
                thrift: 70,
              },
              sprite: {
                form: "prism",
                colors: ["#e8e6f0", "#1d1a28"],
                eyes: 1,
                mark: "dot",
              },
            },
          ],
        },
      ],
    },

    // ------------------------------------------------------------ 保管
    {
      id: "storage",
      name: "保管・データ",
      scales: "service",
      note: "成果物、ログ、台帳の置き場所。消えると証跡ごと消えます。",
      providers: [
        {
          id: "s3",
          name: "Amazon S3",
          note: "オブジェクト保管の基準になっている置き場。取り出しに転送料がかかる。",
          entries: [
            {
              id: "objects",
              name: "S3 オブジェクトストレージ",
              kind: "成果物の保管",
              note: "ビルド成果物と provenance の保管先。値は S3 標準・US East の表示。",
              released: null,
              checked: "2026-08-15",
              source: "https://aws.amazon.com/s3/pricing/",
              facts: [
                ["保管", "$0.023 / GB / 月（標準・US East・最初の50TB）"],
                ["書き込み系", "PUT/COPY/POST $0.005 / 1,000リクエスト"],
                ["読み取り系", "GET $0.0004 / 1,000リクエスト"],
                ["外向き転送", "$0.09 / GB（無料枠を超えた分）"],
                [
                  "無料枠",
                  "新規は6か月間 $200 クレジット・全顧客に 100GB/月の外向き転送",
                ],
              ],
              stats: {
                speed: 70,
                isolation: 85,
                scale: 98,
                ops: 70,
                thrift: 60,
              },
              sprite: {
                form: "disk",
                colors: ["#e8963f", "#f7d16b"],
                eyes: 1,
                mark: "ring",
              },
            },
          ],
        },
        {
          id: "r2",
          name: "Cloudflare R2",
          note: "外向き転送が無料の置き場。配信と同じ会社にまとめられる。",
          entries: [
            {
              id: "objects",
              name: "R2 オブジェクトストレージ",
              kind: "成果物の保管",
              note: "取り出しの多い成果物ほど S3 との差が出る。低頻度クラスは30日の最低保管期間つき。",
              released: null,
              checked: "2026-08-15",
              source: "https://developers.cloudflare.com/r2/pricing/",
              facts: [
                ["保管", "$0.015 / GB / 月（標準）・$0.01（低頻度）"],
                ["書き込み系", "Class A $4.50 / 100万リクエスト"],
                ["読み取り系", "Class B $0.36 / 100万リクエスト"],
                ["外向き転送", "無料"],
                ["無料枠", "10 GB月・Class A 100万/月・Class B 1,000万/月"],
              ],
              stats: {
                speed: 78,
                isolation: 78,
                scale: 88,
                ops: 82,
                thrift: 88,
              },
              sprite: {
                form: "disk",
                colors: ["#f2a03c", "#e8e0f0"],
                eyes: 1,
                mark: "dot",
              },
            },
          ],
        },
        {
          id: "postgres",
          name: "PostgreSQL",
          note: "台帳と状態の正本を置く関係データベース。ソフト自体は無償。",
          entries: [
            {
              id: "database",
              name: "PostgreSQL",
              kind: "関係データベース",
              note: "複式の台帳と outbox を同じトランザクションに入れるための土台。この試作では未導入。",
              released: null,
              checked: "2026-08-15",
              source: "https://www.postgresql.org/about/licence/",
              facts: [
                ["ライセンス", "PostgreSQL License（BSD/MIT に近い寛容型）"],
                ["料金", "無償。商用利用のロイヤリティもなし"],
                ["提供形態", "自己ホスト／各社のマネージド（そちらは別料金）"],
                ["バックアップ", null],
                ["SLA", null],
              ],
              stats: {
                speed: 74,
                isolation: 80,
                scale: 82,
                ops: 68,
                thrift: 95,
              },
              sprite: {
                form: "disk",
                colors: ["#5fa8e0", "#e8e0f0"],
                eyes: 2,
                mark: "cross",
              },
            },
          ],
        },
      ],
    },

    // -------------------------------------------------- 開発・運用サービス
    {
      id: "dev",
      name: "開発・運用サービス",
      scales: "service",
      note: "コードの正本、長時間処理、監視。会社の背骨にあたる契約。",
      providers: [
        {
          id: "github",
          name: "GitHub",
          note: "顧客プロジェクトの正本を置く先。短命トークンの App 経由で触る。",
          entries: [
            {
              id: "app",
              name: "GitHub App / リポジトリ",
              kind: "リポジトリ・権限",
              note: "branch と commit と PR が通常経路。権限は App のインストール単位に閉じる。",
              released: null,
              checked: "2026-08-15",
              source: "https://github.com/pricing",
              facts: [
                [
                  "無料",
                  "$0・プライベートリポジトリ無制限・Actions 2,000分/月・Packages 500MB",
                ],
                [
                  "Team",
                  "$4 / ユーザー / 月・Actions 3,000分/月・Packages 2GB",
                ],
                [
                  "Enterprise",
                  "$21 / ユーザー / 月〜・Actions 50,000分/月・Packages 50GB",
                ],
                ["権限モデル", "App のインストール単位"],
                ["SLA", null],
              ],
              stats: {
                speed: 70,
                isolation: 88,
                scale: 90,
                ops: 86,
                thrift: 80,
              },
              sprite: {
                form: "cube",
                colors: ["#9a95b0", "#1d1a28"],
                eyes: 2,
                mark: "ring",
              },
            },
          ],
        },
        {
          id: "temporal",
          name: "Temporal",
          note: "長時間処理を持ちこたえる仕組み。再試行、タイムアウト、承認待ちの担当。",
          entries: [
            {
              id: "workflow",
              name: "Temporal Workflow",
              kind: "耐久ワークフロー",
              note: "HTTP の中に長時間処理を閉じ込めないための層。自分で建てるなら無償。この試作では未導入で、in-memory の代用品が動いている。",
              released: null,
              checked: "2026-08-15",
              source: "https://temporal.io/pricing",
              facts: [
                ["Essentials", "$100 / 月〜（100万アクション込み）"],
                ["Business", "$500 / 月〜（250万アクション込み）"],
                [
                  "超過アクション",
                  "次の500万まで $50 / 100万、量に応じ $25 / 100万まで低下",
                ],
                ["ストレージ", "アクティブ $0.042 GBh・保持 $0.00105 GBh"],
                ["無料クレジット", "$1,000"],
                ["自己ホスト", "無償（オープンソース。インフラ費用は自前）"],
              ],
              stats: {
                speed: 60,
                isolation: 82,
                scale: 88,
                ops: 64,
                thrift: 70,
              },
              sprite: {
                form: "ring",
                colors: ["#3fd7a6", "#f2c14e"],
                eyes: 3,
                mark: "spark",
              },
            },
          ],
        },
        {
          id: "sentry",
          name: "Sentry",
          note: "壊れたときに気づくための監視。秘密を運ばせないのが前提。",
          entries: [
            {
              id: "monitoring",
              name: "エラー監視",
              kind: "監視・通知",
              note: "相関IDは通すが、prompt 全文や個人情報は既定で出さない。価格は年払いの表示。",
              released: null,
              checked: "2026-08-15",
              source: "https://sentry.io/pricing/",
              facts: [
                ["無料", "Developer: $0・エラー5,000件・保持30日・1ユーザー"],
                ["Team", "$26 / 月（年払い）・エラー5万件・保持最大90日"],
                ["Business", "$80 / 月（年払い）・エラー5万件"],
                ["共通枠", "ログ5GB・トレース500万スパン・リプレイ50"],
                ["超過", "従量で追加可"],
              ],
              stats: {
                speed: 82,
                isolation: 62,
                scale: 78,
                ops: 90,
                thrift: 72,
              },
              sprite: {
                form: "ring",
                colors: ["#d16a9a", "#f7d16b"],
                eyes: 3,
                mark: "cross",
              },
            },
          ],
        },
      ],
    },

    // ---------------------------------------------------------- 決済・公開
    {
      id: "market",
      name: "決済・公開先",
      scales: "service",
      note: "お金の出入りと、作ったものを世に出す先。どれも承認なしには触りません。",
      providers: [
        {
          id: "stripe",
          name: "Stripe",
          note: "課金と分配。内部台帳と同一視しないのが約束。料金は日本向けページの表示。",
          entries: [
            {
              id: "payments",
              name: "決済・送金",
              kind: "決済",
              note: "商品・価格・返金・Connect 送金は、いずれも承認された操作だけ。この試作では未導入。",
              released: null,
              checked: "2026-08-15",
              source: "https://stripe.com/pricing",
              facts: [
                ["国内カード", "3.6% / 成功した決済ごと（固定費の記載なし）"],
                ["海外カード", "3.6% + 通貨換算 2%"],
                ["コンビニ決済", "3.6%（最低 ¥120）・銀行振込 1.5%"],
                ["Connect", "プラットフォーム手数料は最低 0.25%"],
                ["初期・月額費用", "なし。標準料金では返金手数料もなし"],
              ],
              stats: {
                speed: 70,
                isolation: 90,
                scale: 88,
                ops: 78,
                thrift: 60,
              },
              sprite: {
                form: "prism",
                colors: ["#6a7ae8", "#e8e0f0"],
                eyes: 2,
                mark: "spark",
              },
            },
          ],
        },
        {
          id: "godot",
          name: "Godot",
          note: "生成ゲームのテンプレートと書き出し。成果物の作り手側。",
          entries: [
            {
              id: "engine",
              name: "Godot エンジン",
              kind: "ゲームエンジン",
              note: "headless で検査して、成果物として書き出すところまでを担当。この試作では未導入。",
              released: null,
              checked: "2026-08-15",
              source: "https://godotengine.org/license/",
              facts: [
                ["ライセンス", "MIT（Expat）"],
                ["料金", "無償。商用利用も可"],
                ["ロイヤリティ", "なし"],
                ["条件", "配布物に著作権表示とライセンス文を含める"],
                ["書き出し先", null],
              ],
              stats: {
                speed: 72,
                isolation: 70,
                scale: 74,
                ops: 76,
                thrift: 100,
              },
              sprite: {
                form: "beast",
                colors: ["#5fa8e0", "#e8e0f0"],
                eyes: 2,
                mark: "dot",
              },
            },
          ],
        },
        {
          id: "itch",
          name: "itch.io",
          note: "作ったゲームを出す先の一つ。取り分を作者が決められる珍しい造り。",
          entries: [
            {
              id: "store",
              name: "ストア公開",
              kind: "公開先",
              note: "公開・値付け・取り下げはすべて承認付きの操作。この試作では未導入。",
              released: null,
              checked: "2026-08-15",
              source: "https://itch.io/docs/creators/payments",
              facts: [
                ["レベニューシェア", "既定 10%。作者が 0〜100% で設定できる"],
                [
                  "決済手数料",
                  "$0.30 + 2.9%（シェア設定に関わらず差し引かれる）",
                ],
                ["受取例", "$10 の販売・既定10%で作者の受取は約 $8.41"],
                ["推奨最低価格", "$2（手数料の比率が高くなるため）"],
                ["審査", null],
              ],
              stats: {
                speed: 80,
                isolation: 55,
                scale: 62,
                ops: 86,
                thrift: 88,
              },
              sprite: {
                form: "beast",
                colors: ["#e06b6b", "#f7d16b"],
                eyes: 2,
                mark: "wave",
              },
            },
          ],
        },
      ],
    },
  ],
};
