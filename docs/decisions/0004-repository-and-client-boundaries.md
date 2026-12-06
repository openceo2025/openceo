# ADR 0004: Separate project repositories and client economic boundaries

- Status: Accepted
- Date: 2026-08-09

## Context

生成されるゲームやWeb projectをControl Plane monorepoへ混在させると、権限、release、履歴、顧客間隔離が曖昧になります。また、offline desktop productがcloudの出金可能な経済recordを自己生成できる設計は不正と照合不能を招きます。

## Decision

- OpenCEO本体はmonorepoとする。
- 生成・管理対象projectはprojectごとのGit repositoryを正本にする。
- GitHub連携はGitHub Appと短命installation tokenを使い、agent変更は原則branch/commit/PRで行う。
- user clientはPWAを先行し、必要性が実測された後にCapacitorを検討する。
- Tauri 2のlocal版は別productとし、cloudのwithdrawable balance、credential、approvalを共有・移入しない。

## Consequences

- project provisioning、repository identity、artifact provenanceが明示的に必要です。
- local-first機能は提供できるが、cloud経済圏への同期対象を厳格に制限します。
- mobile store対応を初期vertical sliceから外せます。

## Alternatives rejected

- 全顧客projectをOpenCEO monorepoへ保存する。
- agentへ長命GitHub PATを渡す。
- PWA、Capacitor、Tauriを同時に初期実装する。
- local transactionをそのままwithdrawable cloud balanceへ同期する。
