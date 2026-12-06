# Contributing

OpenCEOへの変更は、[AGENTS.md](AGENTS.md) の作業契約と [開発ワークフロー](docs/development/workflow.md) に従います。

最小手順:

```powershell
git status --short --branch
npm.cmd run task:next
npm.cmd run gate
```

- 原則として1変更1タスクにします。
- hard-to-reverseな判断は先にADRへ記録します。
- behavior変更にはtest、contract変更には互換性方針を含めます。
- 実際に成功した検査だけを報告します。
- commitやpushは、ユーザーまたは担当workflowが明示的に要求した場合だけ行います。

## ライセンスと CLA

OpenCEO は `AGPL-3.0-only` です（[LICENSE](LICENSE)）。プルリクエストは、テンプレートのチェック欄と GitHub のユーザー名で [CLA.md](CLA.md) に同意したものだけを受け取ります。CLA は、著作権をコントリビューターに残したまま、プロジェクトが次のことをできるようにします。

- コントリビューションを AGPL の版で公開すること
- 別の商用ライセンスを提供すること（[COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md)）
- 将来の事業や資産の取引で、プロジェクトとコントリビューションの権利を移すこと

CLA の表明ができないコードは出さないでください。勤務先などがそのコードに権利を持つときは、出す前に許可を得てください。

## 公開リポジトリに入れないもの

人の PC のアカウント名・PC の名前・私的なネットワークのアドレス・メールアドレス、勤務先や顧客のデータ、実在の画面や記録は入れません。`corepack pnpm run check:public`（gate に含まれます）が文字で分かるものを止めますが、画像の中身や人の名前は見分けられません。出す人が確かめてください（[ADR 0151](docs/decisions/0151-a-public-repository.md)）。

## フォークと名前

フォークと改変は AGPL のもとで歓迎します。改変したものを公開・提供するときは、[TRADEMARKS.md](TRADEMARKS.md) に従って別の名前を使い、公式の OpenCEO であるかのように見せないでください。
