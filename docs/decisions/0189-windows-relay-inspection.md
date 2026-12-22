# 0189 Windows での継続窓口検査を親シェルから分離する

CO-200 採用。ADR 0187 の検査で PowerShell 7 のモジュール探索先を引き継ぐと Windows PowerShell 5.1 が Get-Acl を発見できない場合がある。

検査の子だけに標準の C:\Windows、組み込みモジュールの場所、対象と旧 PID を渡す。実行ファイルと作業場所を固定し、親の PATH、PSModulePath、秘密をコピーしない。プロファイルと自動ロードを無効にし、Desktop 5.1 の組み込み Utility、Management、Security、CimCmdlets の順で各マニフェスト を絶対パスで読み込み、モジュール名付きで照会する。

CimCmdlets の初期化には Set-Alias が必要なため、Utility 読込直後に提供元も検査する。

標準外の Windows 配置、矛盾する環境、モジュールの確認失敗では自動復帰を停止する。共有、ACL、同一性、旧プロセスの検査は維持する。設定や権限の変更は行わない。fake は起動引数、環境、停止条件と窓口の挙動を検査する。実際の OS 上の ACL と共有照会は別途検証する。
