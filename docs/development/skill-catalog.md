# ローカルのジャンル別スキル台帳

このCLIは、明示したworkspaceの `.openceo-skills` へスキルを取り込み、審査済みの内容を社員別の参照manifestにします。ネット接続、インストール、スクリプト実行、社員権限の変更は行いません。設計と未実装範囲は [ADR 0119](../decisions/0119-reviewed-local-skill-catalogue.md) を参照してください。

```powershell
node scripts/skill-catalog.mjs --help
node scripts/skill-catalog.mjs init --workspace C:\work\skill-review
node scripts/skill-catalog.mjs list --workspace C:\work\skill-review --genre image
```

`--workspace` は既存の絶対パスが必須です。相対入力はその中だけを参照します。社員台帳は明示指定したローカルファイルだけを読み、実会社の設定を探索しません。出力ディレクトリをGit等で共有するかは、利用者が判断してください。

`list` はジャンル manga / image / video / website と状態 quarantined / reviewed で絞れます。初期状態には公式の探索先2件だけがあり、利用可能なスキルは0件です。探索先のgenreは収集対象の分類です。そのリポジトリ内に全ジャンルの配布物があることや、個別ライセンスを保証しません。

## 取込と更新

取得・確認したスキルをworkspace内の、SKILL.mdのnameに一致するディレクトリへ用意します。取込JSONの例です。

```json
{
  "schemaVersion": "openceo.skill-import.v1",
  "collectedAt": "2026-11-06T00:00:00.000Z",
  "skills": [
    {
      "id": "example-image",
      "name": "example-image",
      "title": "画像制作の手順",
      "description": "画像制作を行う仕事で使う参照。",
      "genres": ["image", "manga"],
      "sourceUrl": "https://example.org/skills/example-image",
      "license": "unknown",
      "revision": "0000000000000000000000000000000000000000",
      "directory": "incoming/example-image"
    }
  ]
}
```

このURLとrevisionは形式説明用です。実際には確認した出典・個別license・immutable commitを指定します。revisionは40/64桁の小文字hex commit、または全ファイルsnapshotの `sha256:<64桁>` のみ受け付けます。`main` / `latest` は拒否します。SKILL.mdはfrontmatterの `name` と `description` にplain / quoted scalarを使う必要があります。folded / literal scalarなどのYAMLは未対応として拒否します。任意metadataは保持元ファイルに残り、name/descriptionだけを検証します。

```powershell
node scripts/skill-catalog.mjs import --workspace C:\work\skill-review --input incoming.json
node scripts/skill-catalog.mjs refresh --workspace C:\work\skill-review --input incoming-new-version.json
```

`refresh` もローカル入力の明示取込です。全ファイルと相対パスをdigestで固定したsnapshotを作り、返り値にexact digestを出します。取込は毎回quarantinedになり、更新前の審査は継承しません。全入力の形式と元ファイルを検証してから台帳を更新します。ファイルコピー途中で失敗した場合は台帳に採用せず、未参照snapshotが残る場合があります。

1スキル最大256ファイル、256ディレクトリ、ファイル2MB、全体8MB、パス深さ24要素、1取込最大100件です。workspace以下のリンク・junction、越境パス、Windows特殊名は拒否します。同時書込はlockで拒否し、台帳は一時ファイルから置き換えます。プロセスを強制終了してlockが残った場合は、実行中のCLIがないことを確認してから利用者が残存lockを調べてください。自動解除はしません。

## 審査して社員へ参照を付ける

実際のSKILL.md・同梱コード・参照先・依存・対応環境・個別licenseを確認します。`unknown` licenseは審査完了にできないため、確認したlicenseで再取込してください。reviewは所見の記録で、自動的な安全性監査ではありません。

```powershell
node scripts/skill-catalog.mjs review --workspace C:\work\skill-review --id example-image --digest <取込で返ったdigest> --reviewer アオイ --note "全ファイルと個別ライセンスを確認した所見"
```

社員台帳の例です。このファイルに権限やモデルなどの項目は持ちません。

```json
{
  "schemaVersion": "openceo.skill-roster.v1",
  "employees": [{ "id": "aoi", "name": "アオイ" }]
}
```

```powershell
node scripts/skill-catalog.mjs assign --workspace C:\work\skill-review --roster roster.json --employee aoi --id example-image --digest <審査済みdigest>
node scripts/skill-catalog.mjs brief --workspace C:\work\skill-review --roster roster.json --employee aoi --genre image
```

割当結果は `.openceo-skills/assignments/aoi.json` に保存されます。`brief` は選ばれた参照だけを標準出力へ返し、仕事に渡す短い文として使えます。割当とbriefの両方でsnapshotを再照合し、内容改変や旧版割当はエラーにします。役割・契約・権限・予定の変更や公開の承認にはなりません。実社員への自動反映、画面ボタン、定期ネット収集は未実装です。

## オフラインfixtureによる一連の実演

```powershell
node --test tests/skill-catalog.test.mjs
```

先頭テストは日本語の一時workspaceにfixtureを作り、別NodeプロセスのCLIで init / list / import / review / assign / brief を順に実行します。実スキルの品質・実社員runtimeへの反映は検証していません。
