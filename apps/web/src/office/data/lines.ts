/**
 * Every line the office speaks.
 *
 * The engine owns the branching — which choice grants an approval, which one
 * hands over an artifact — and this file owns the words. Rewriting a line, or
 * translating the whole prototype, never means touching `index.html`.
 *
 * `{name}` and friends are filled in by the engine. The ones it passes are
 * named in the comment above each entry; an unknown placeholder is left in the
 * text as written, so a typo shows up on screen instead of disappearing.
 *
 * A character listed under `people` says those lines in turn, one per talk, and
 * has no other behaviour. That is the whole difference between somebody who
 * works here and somebody who lives outside.
 */
export const LINES = {
  /** Screens and report pages employees made (ADR 0095). */
  pages: {
    /** {title} */
    preview: "プレビューを開く: {title}",
    /** {title} */
    report: "報告ページを開く: {title}",
    comment: "この画面について伝える",
    /** {title} */
    commentStart: "「{title}」の画面について: ",
  },
  /** A reply in its shape (ADR 0095). */
  reply: {
    more: "▸ くわしく",
    less: "▾ たたむ",
    copy: "コピー",
    copied: "コピーしました",
    copyFailed: "コピーできませんでした",
  },
  ui: {
    /** {name}, {role} — the heading over what somebody says. */
    speaker: "{name}（{role}）",
    idleSpeaker: "オフィス",
    idle: "人や家具をタッチ（クリック）すると、ここに会話が出ます。会話の選択肢もここに並びます。",
    close: "話を終える",
    /** Said by anybody whose state has no line written for it. */
    silence: "……",
    /** What the panel says in the owner's room, before anybody is spoken to. */
    idleCompany:
      "社員をタッチすると話しかけられます。机の PC は Mind Atlas、下の壁のドアは社員の採用です。本棚や端末にも、タッチすると何の場所かが出ます。左上のメニューからは、社員の一覧や会社情報が見られます。",
  },

  /** Notifications when somebody calls the owner (ADR 0088). */
  notify: {
    title: "通知",
    granted:
      "通知を受け取ります。返事が来たときと、許可を求められたときに知らせます。オフィスを開いて見ているあいだは、知らせません。通知を押すと、新しいタブではなく、このタブに戻ります。オフィスのタブは開いたままにしておいてください。",
    denied:
      "通知が許可されていません。ブラウザのサイトの設定で、このページの通知を「許可」にしてから、もう一度選んでください。",
    unsupported:
      "このブラウザでは通知が使えません。iPhone では、Safari の共有から「ホーム画面に追加」したオフィスで使えます。",
    /** {name} */
    replied: "{name}から返事があります",
    /** {name} */
    approval: "{name}が許可を求めています",
    /** {name} — they said the owner must act (ADR 0104). */
    needed: "{name}が社長の操作を待っています",
    /** {name} — a decision they asked for (ADR 0153). */
    decision: "{name}が決めてほしいことがあります",
    /** Under it: touching it opens the decision's page (ADR 0175). */
    decisionBody: "押すと、判断ページが開きます。",
    /** {name} — the report's own title: 朝の報告（12/07 08:00）(ADR 0153). */
    digest: "{name}",
    /** An account waiting for the owner's own check (ADR 0154). */
    hold: "あなたの確認を待っているアカウントがあります",
    holdBody:
      "人間確認などが出たので、OpenCEO が止めています。確認を通したら、オフィスで止めを外してください。",
    /** {name} — a run asked the owner something (ADR 0102). */
    question: "{name}が質問しています",
    /** {name} */
    reply: "{name}から返事があります",
    /** {name} */
    fallen: "{name}が倒れています（ログインが切れました）",
    /** {name} — their agency's money ran out (ADR 0178). */
    credit: "{name}の派遣元の残高が切れています",
    creditBody:
      "入金するか、社員管理でモデルを変えてください。それまで自動では起こしません。",
    /** {name} — a scheduled run could not start (CO-120). */
    missed: "{name}の予定が始まれませんでした",
    /** Under it: what it means. */
    missedBody: "予定の時刻に起動できず、この回は何もしていません。",
    /** Before the title of a call from somebody working the PC itself. */
    urgent: "【社長の返事待ち・PC作業】",
    urgentBody:
      "PC やブラウザを使う作業の途中で、社長の返事を待っています。オフィスを開いて答えてください。",
    /** Before a reply's call (CO-076). */
    replyMark: "【返信あり】",
    /** {project} */
    work: "「{project}」の仕事",
    talk: "会話",
    /** {which}, {said} — over a talk opened from a call (CO-076). */
    heading: "【返信あり】{which}への返事（依頼:「{said}」）",
    /** {count} — the how-many-th call this is. */
    again: "（{count}回目）",
    about:
      "社員が止まって社長を待つと、知らせます。PC やブラウザを動かしている社員のときは、答えるまで何度も知らせます。",
    pcOn: "PC：右下に Windows の通知を出しています（オフィスを開いていなくても出ます）。Windows の通知を押すと、Windows の決まりで新しいタブが開きます。下の「このブラウザでも受け取る」で通知を許可すると、オフィスのタブが開いているあいだは、このタブが通知を出し、押すとこのタブに戻ります。タブが通知を出せなかったときは、Windows の通知で知らせます。",
    pcOff: "PC：Windows の通知は止めています。",
    pcNone: "PC：この PC では Windows の通知を出せません。",
    phoneOn:
      "スマホ：ntfy で知らせています。ntfy のアプリで、サーバー {server} のトピック「{topic}」を購読してください（QR でも開けます）。このトピックは鍵です。人に見せないでください。",
    phoneOff:
      "スマホ：まだです。ブラウザを閉じていても、画面の上に出てバイブで知らせるには、「スマホに強く知らせる」を使ってください。",
    browser: "このブラウザでも受け取る",
    pcStart: "PC の通知を出す",
    pcStop: "PC の通知を止める",
    phoneStart: "スマホに強く知らせる（ntfy）",
    phoneAsk:
      "スマホに、無料の ntfy（ntfy.sh）を通して知らせます。スマホに ntfy のアプリを入れて、次に出るトピックを購読してください。送るのは「だれが・何を待っているか」だけで、作業の中身やコマンドは送りません。ただし ntfy.sh のサーバーを通ります。使いますか？",
    phoneYes: "使う",
    phoneStop: "スマホの通知を止める",
    phoneRenew: "トピックを作り直す",
    copyTopic: "トピックをコピー",
    test: "試しに送る",
    /** {sent}, {failed} */
    tested: "送りました：{sent}\n送れなかった：{failed}",
    testTitle: "OpenCEO の通知のテストです（このタブから）",
    testBody: "これが見えていれば、このタブからの通知が届きます。",
    testTabShown: "このタブの通知：ブラウザに渡しました",
    testTabFailed: "このタブの通知：出せませんでした（記録に残しました）",
    testTabOff: "このタブの通知：許可していないので、試していません",
    testHint:
      "「送りました」「渡しました」は、Windows やブラウザが受け取ったという意味です。画面に出ないときは、Windows の応答不可（集中モード）か、Windows の通知の設定で Chrome や PowerShell がオフになっていないかを見てください。",
    none: "なし",
    pcName: "PC",
    phoneName: "スマホ",
    qrAlt: "ntfy のトピックを開く QR コード",
  },

  /** What each picture over somebody's head means (ADR 0080). */
  icons: {
    title: "アイコンの意味",
    intro:
      "社員の頭の横に出る絵は、いまの作業を表します。左の表に、絵と名前を並べています。",
    list: [
      { kind: "book", name: "本", means: "資料やファイルを読んでいる" },
      { kind: "terminal", name: "端末", means: "コマンドを実行している" },
      {
        kind: "globe",
        name: "地球",
        means: "Web を検索したり読んだりしている",
      },
      { kind: "chat", name: "吹き出し", means: "チャットや伝言板を使っている" },
      { kind: "cloud", name: "雲", means: "クラウドの保存場所を使っている" },
      { kind: "toolbox", name: "道具箱", means: "そのほかの道具を使っている" },
      { kind: "thinking", name: "考え中", means: "どう進めるか考えている" },
      { kind: "pen", name: "ペン", means: "書いている（返事やファイル）" },
      { kind: "waiting", name: "砂時計", means: "許可や答えを待っている" },
      { kind: "unknown", name: "？", means: "この画面がまだ知らない作業" },
    ],
    badge: {
      name: "黄色い！",
      means: "返事があるか、許可を求めている。タッチすると読めます",
    },
  },

  /**
   * What the company stands on, when something is wrong, in big letters over
   * the room (ADR 0078). Nothing typed is lost while it shows.
   */
  health: {
    offline:
      "OpenCEO のサーバーにつながりません。起動用の bat が動いているか見てください。書きかけの言葉は消えずに残ります。",
    noBridge:
      "Mind Atlas のブリッジが止まっています。社員は話せません。起動用の bat を動かし直してください。",
    atlasClosed:
      "Mind Atlas が開かれていません。社員が Mind Atlas に書けないので、机の PC から開いてください。",
    /** {detail} */
    atlasStale: "{detail}",
  },

  /** Things in the room you can use. {label} is the thing's name. */
  objects: {
    /** The door, which is where candidates come in (ADR 0053). */
    door: {
      ask: "入口のドア。社員の候補を呼ぶと、ここから入ってきます。",
      waiting:
        "入口のドア。候補が来ています。話しかけて、迎える人を選んでください。",
      call: "候補を呼ぶ",
      closed: "入口のドア。今は外へは出ません。",
      child: "入口のドア。この部屋にいるのは、ゲームを作るAIの1人だけです。",
    },
    /** The owner's own desk in the middle, and everybody else's (ADR 0078). */
    desk: {
      /** {name} */
      label: "{name}の机",
      /** {name} */
      say: "{name}の机と PC。{name}は Mind Atlas に書いたり読んだりするとき、ここで作業する。",
      /** Where somebody is while they use Mind Atlas. */
      atlas: "自分の机の PC（Mind Atlas）",
      /** On the PC of somebody whose model is the agency's default. */
      defaultModel: "既定のモデル",
    },
    bed: "仮眠ベッド。月額プランの枠を使い切った社員は、枠が戻るまでここで眠る。",
    /** A short name on each piece, always shown on the room (ADR 0078). */
    names: {
      pc: "社長のPC",
      frame: "額縁",
      "shelf-brief": "資料棚",
      "shelf-docs": "文書棚",
      "shelf-code": "コード棚",
      "shelf-other": "その他棚",
      terminal: "端末",
      web: "ネット机",
      chat: "伝言板",
      cloud: "クラウド棚",
      toolbox: "道具箱",
      bed: "仮眠ベッド",
      door: "入口",
    },
    /** Moving furniture (ADR 0078). */
    move: "動かす",
    /** Moving somebody's seat (ADR 0088). */
    moveSeat: "席を動かす",
    /** {name} */
    moveSeatWhere:
      "{name}の席を、どこへ動かしますか？ 座る床をタッチしてください。机は、その横（部屋の真ん中の側）に置きます。",
    /** {name} */
    seatMoved: "{name}の席を動かしました。",
    /** {label} */
    moveWhere:
      "{label}をどこへ動かしますか？ 置きたい床をタッチしてください。棚や机は、前に社員が立つ1マスも空いている必要があります。",
    moveBack: "元の場所に戻す",
    moveCancel: "やめる",
    /** {label} */
    moved: "{label}を動かしました。",
    moveBad:
      "そこには置けません。何もない床で、社員の席や通り道、ほかの家具の前でないところを選んでください。",
    /** {error} */
    moveFailed: "（動かせませんでした。{error}）",
    pc: {
      /** Mind Atlas, opened from the menu (CO-078). */
      title: "Mind Atlas",
      ask: "Mind Atlas を開きますか？ 戻るときは、Mind Atlas の左上にある「オフィスに戻る」を押してください。",
      open: "Mind Atlas を開く",
      cancel: "やめる",
      opening:
        "Mind Atlas を開きました。戻るときは、Mind Atlas の左上にある「オフィスに戻る」を押してください。",
      unwired: "PC はまだどこにもつながっていません。",
      child: "この部屋の PC は、ゲーム作りのためだけに使います。",
    },
    /**
     * The places employees walk to (CO-004), by the id in `WORLD.room.places`.
     * What each one says when the owner walks up to it.
     */
    places: {
      "shelf-brief":
        "社員の資料の棚。社員が自分の自己紹介や記憶、憲法を読むとき、ここに来る。",
      "shelf-docs": "文書の棚。説明書や計画を読むとき、社員はここに来る。",
      "shelf-code": "コードの棚。ソースコードを読むとき、社員はここに来る。",
      "shelf-other":
        "そのほかの棚。どの棚にも当てはまらない資料は、決まった棚に分けて置かれる。ここに来るのは、その一部と、見せられない場所の資料を読むとき。",
      terminal: "端末。社員がコマンドを実行するとき、ここに座る。",
      web: "ネットにつながる机。社員が Web を検索したり読んだりするとき、ここに来る。",
      chat: "伝言板。社員が Slack のようなチャットを使うとき、ここに来る。",
      cloud: "クラウドの棚。社員がクラウドストレージを使うとき、ここに来る。",
      toolbox:
        "道具箱。置き場所の決まっていない道具や、この部屋がまだ知らない作業のとき、社員はここに来る。",
    },
    placeAbout: "社員が仕事のときに来る場所。",
  },

  /** Real work: projects, asking for work, and approvals (CO-019, ADR 0064). */
  work: {
    projectsTitle: "プロジェクト",
    projectsEmpty: "プロジェクトはまだありません。",
    addProject: "プロジェクトを足す",
    addPlaceholder:
      "1行目に名前、2行目にこの PC のフォルダ（例 C:\\Users\\you\\veg）、3行目に Mind Atlas のスペースでこのプロジェクトの枝になるノードの名前（なければ名前と同じ）",
    /** {name} */
    added:
      "プロジェクト「{name}」を足しました。社員に話しかけて「社員管理」の「プロジェクトで作業を頼む」から頼めます。話しかけて頼むこともできます。",
    /** {error} */
    failed: "（うまくいきませんでした。{error}）",
    ask: "プロジェクトで作業を頼む",
    /** Where new projects are made (ADR 0086). */
    root: "新しいプロジェクトを置く場所",
    /** {folder} */
    rootFound: "{folder}（ほかのプロジェクトがある場所）",
    rootNone: "まだ決まっていません",
    rootAsk:
      "新しいプロジェクトを、この PC のどのフォルダの下に作りますか？ フォルダの場所を書いて送ってください（例 C:\\Users\\you\\repos）。空のまま送ると、ほかのプロジェクトがある場所に戻ります。",
    /** {folder} */
    rootSet: "新しいプロジェクトは {folder} の下に作ります。",
    rootCleared:
      "新しいプロジェクトは、ほかのプロジェクトがある場所に作ります。",
    /** Who works on a project (ADR 0080). */
    members: "担当",
    noMembers: "まだいません",
    setMembers: "担当を決める",
    /** A shared foundation, like R10 (ADR 0095). */
    sharedMembers: "なし（共有の基盤。誰でも使えます）",
    share: "共有の基盤にする（担当なしで誰でも使う）",
    unshare: "共有の基盤をやめる",
    /** One at a time on a foundation (ADR 0096). */
    oneAtATime: "同時に使えるのは",
    oneOn: "1人だけ（順番に使う）",
    oneOff: "何人でも",
    using: "いま使っている",
    nobody: "だれも",
    /** {names} */
    waiting: "（待っている: {names}）",
    member: "担当",
    membersHint:
      "タッチで担当にしたり外したりします。1人が複数のプロジェクトを、1つのプロジェクトを複数人が担当できます。社員に会話で頼んで決めてもらうこともできます。",
    /** {name} */
    which:
      "{name}に、どのプロジェクトの作業を頼みますか？\n（ふつうに話しかけるのは相談で、ファイルは読むだけです。ここで頼むと、そのプロジェクトのフォルダでファイルを書き換えたり、コマンドを実行したりします。どこまで許可なしで進めるかは「承認のしかた」で決まります。）",
    noProjects:
      "プロジェクトがまだありません。メニューの「プロジェクト」から足してください。",
    /** {name}, {project} */
    placeholder: "{name}に頼む、{project}の仕事",
    /** {name}, {project} */
    sent: "（{name}に{project}の仕事を頼みました。書き換えやコマンドの前には、許可を求めてきます。）",
    /** {name} */
    approvalAsk: "{name}が許可を求めています。",
    command: "コマンド",
    place: "場所",
    /** After a path outside the project's folder. */
    outside: "（プロジェクトの外）",
    reason: "理由",
    files: "変えるファイル",
    /** {at} */
    expires: "（{at} までに答えないと、断ったことになります）",
    allow: "許可する",
    deny: "断る",
    more: "全部見る",
    allowed: "許可しました。",
    denied: "断りました。",
    /** Under somebody whose request waits. */
    waitingLabel: "許可待ち",
  },

  /** Everybody's conversation, and talking to everybody (CO-018, ADR 0063). */
  conversation: {
    title: "会話ログ",
    empty: "まだ会話はありません。",
    /** {at}, {from}, {to}, {text} */
    row: "{at} {from} → {to}\n{text}",
    all: "全員",
    owner: "社長",
    /** OpenCEO itself: retrospectives and work ending (ADR 0068). */
    openceo: "OpenCEO",
    gone: "退職した社員",
    broadcastTitle: "全員に話す",
    broadcastPlaceholder: "全員に伝えること（全員が返事をします）",
    /** {names} */
    broadcastSent:
      "{names}に伝えました。返事が来ると、それぞれに「返事があります」と出ます。",
    /** {names} — those who could not be reached, with why. */
    broadcastSkipped: "\n届かなかった人: {names}",
    broadcastNobody: "誰にも届きませんでした。",
    /** {error} */
    broadcastFailed: "（伝えられませんでした。{error}）",
    /** {name} — a colleague asked them, and they are thinking. */
    askedBy: "（{name}から頼まれて考えています…）",
  },

  /** What waits for the owner, marked on the room (ADR 0070, 0090). */
  alerts: {
    /** {n} */
    approvals: "承認待ち {n}",
    /**
     * {n}, {name}, {what}, {place} — the first request in one line: who, what
     * and where (ADR 0142), so the owner sees it without opening anything.
     */
    approvalFirst: "承認待ち {n}：{name}「{what}」{place}",
    /** {place} — the folder a request runs in. */
    approvalPlace: "（{place}）",
    /** OpenCEO presses 許可する on every request for the owner (ADR 0147). */
    autoApproveOn: "許可を自動で押しています（ON）",
    autoApproveTitle: "許可の自動押し",
    /** The menu row: {state} is ON or OFF. */
    autoApproveRow: "許可を全部自動で押す：{state}",
    /** {n} — replies the owner has not read (the yellow mark). */
    replies: "返事アリ {n}",
    /** {n} */
    proposals: "提案 {n}",
    /**
     * {name} — somebody working the PC waits for the owner (ADR 0102). Their
     * work waits on the owner's answer; nothing is broken (ADR 0110).
     */
    urgent: "社長の返事待ち（PC作業）：{name}",
    /**
     * On the PC, before this tab may notify (CO-106): allowed, a touched
     * notification brings this tab back instead of opening a new one.
     */
    notify: "通知をこのタブで受け取る",
    /** {n} — decisions employees asked the owner for (ADR 0153). */
    decisions: "判断 {n}",
    /** A morning or evening report the owner has not read (ADR 0153). */
    digest: "報告あり",
    /** {n} — accounts waiting for the owner's own check (ADR 0154). */
    holds: "確認待ちのアカウント {n}",
  },
  /** An account waiting for the owner's own check (ADR 0154). */
  hold: {
    title: "止めてあるアカウント",
    /** {account} {reason} {since} {name} */
    card: "{account} を止めています。\n{name}の仕事で「{reason}」が出ました（{since}）。\n\nあなたが確認を通すまで、このアカウントへの投稿は OpenCEO が断り、社員はだれも触りません。Xの人間確認は、スマホのXアプリでこのアカウントにログインすると、アプリの中で通せます。通したら「確認を通した」を押してください。",
    lift: "確認を通した（止めを外す）",
    /** {account} */
    lifted:
      "{account} の止めを外しました。止めていた仕事は自動では始まりません。続けるときは、担当に伝えてください。",
    /** {error} */
    failed: "外せませんでした：{error}",
  },
  /** A decision an employee asked the owner for (ADR 0153). */
  decision: {
    /** {name} {question} {deadline} {unanswered} */
    ask: "{name}が決めてほしいこと：\n{question}\n\n期限 {deadline}（{unanswered}）",
    /** {fallback} — what becomes of a small one left unanswered. */
    fallsBack: "答えがなければ「{fallback}」で進みます",
    /** What becomes of one that leads outside (ADR 0175). */
    waits: "過ぎても、答えがあるまで止めて待ちます",
    /**
     * With what it is about (ADR 0171).
     * {project} {name} {question} {background} {recommend} {passed}
     * {deadline} {unanswered}
     */
    askWith:
      "【{project}】{name}が決めてほしいこと：\n{question}\n\n{background}{recommend}{passed}\n\n期限 {deadline}（{unanswered}）",
    /** {option} */
    recommend: "\nおすすめ：{option}",
    /** {why} */
    passed: "\n秘書が通した理由：{why}",
    /** The decision's page, with its pictures (ADR 0171). */
    page: "判断ページを開く",
    /** {n} */
    pageWithImages: "判断ページを開く（絵 {n} 枚）",
    /** {option} */
    answered: "「{option}」と伝えました。",
    /** {error} */
    failed: "伝えられませんでした：{error}",
  },
  /** Decisions that went on with their default, unanswered (ADR 0175). */
  defaulted: {
    title: "既定で進めた判断",
    head: "期限までに答えがなかったので、既定で進めた判断です。公開・お金・取り消せないものは、ここに入らず、答えを待っています。変えたいときは、その社員に話してください。",
    empty:
      "既定で進めた判断はまだありません。小さい判断だけが、期限が来ると既定で進みます。公開・お金・取り消せないものは、答えがあるまで待ちます。",
    /** {at} {name} {project} {question} {answer} */
    row: "・{at} {name}{project}：{question} → 「{answer}」",
    /** {project} */
    project: "［{project}］",
    /** {name} {at} */
    open: "開く：{name} {at}",
  },
  /** What was kept from the owner's desk (ADR 0171). */
  kept: {
    title: "預かった報告",
    /** {n} — what waits for the secretary to sort. */
    head: "秘書か決まりが預かった報告です。社長を呼ばずに、ここに残しています。（仕分け待ち {n} 件）",
    empty:
      "預かった報告はまだありません。社員の報告と判断は、先に秘書が見て、社長が聞くべきものだけを通します。",
    /** {at} {name} {title} {why} */
    row: "・{at} {name}：{title}（{why}）",
    /** {at} {name} {title} {why} */
    returned: "・{at} {name}：{title}（社員に返した：{why}）",
    /** {name} {at} */
    open: "開く：{name} {at}",
  },

  /** A post's review card, folded (CO-079). */
  publication: {
    /** {state}, {about}, {where}, {request}, {version}, {owner} */
    heading:
      "【{state}】{about} — {where}（依頼 {request}・版 {version}）{owner}",
    byOwner: "・社長の依頼",
    waiting: "社長の確認待ち",
    approved: "承認済み・投稿待ち",
    /** Publisher closed the request; nothing waits (CO-128). */
    closed: "依頼は終了",
    untitled: "（題なし）",
    states: {
      succeeded: "公開済み",
      failed: "失敗",
      outcome_unknown: "結果不明",
      not_started: "投稿前に停止",
      partially_stopped: "一部停止",
      working: "処理中",
    },
    /** {count} — older versions and finished posts left out. */
    older: "（前の版や、終わった投稿 {count} 件は省いています）",
  },

  /** The secretary (CO-021, ADR 0066, 0090). */
  secretary: {
    title: "秘書",
    /** After the secretary's name on the floor. */
    label: "・秘書",
    /** Nobody is the secretary yet. */
    choose:
      "秘書を設定します。秘書は、社長の頼みごとを最初に受けて、組織の役割に沿って同僚に回し、結果をまとめて報告します。振り返りも秘書がします。秘書にする人を選んでください。",
    none: "まず社員を迎えてください。",
    /** {name} — who is the secretary now. */
    current: "いまの秘書: {name}。替えるときは、ほかの人を選んでください。",
    /** {name} — talk to the secretary. */
    talk: "{name}に頼む",
    /** {name} */
    chosen:
      "{name}を秘書にしました。話すときは、その人に触れるか、この画面の「頼む」から。",
    change: "秘書を替える",
    stop: "秘書を置かない",
    stopped: "秘書を置かないことにしました。",
    /** {error} */
    failed: "（秘書を決められませんでした。{error}）",
  },

  /** Retrospectives and proposals (CO-022, ADR 0067). */
  improve: {
    title: "振り返りと提案",
    /** {name} or nobody. */
    secretary: "秘書: {name}",
    noSecretary: "秘書: まだいません（振り返りは秘書がします）",
    /** {since}, {every} */
    next: "次の振り返りまで: 社長との会話 {since}／{every}",
    practices: "■ 会社のやり方",
    noPractices: "（まだありません）",
    /** {id}, {text}, {by} */
    practice: "・[{id}] {text}（{by}）",
    proposals: "■ 社長に決めてほしい提案",
    noProposals: "（いまはありません）",
    /** {id}, {text}, {by} */
    proposal: "・[{id}] {text}（{by}より）",
    /** {id} */
    decide: "{id} を決める",
    /** {id}, {text}, {reason}, {by} */
    detail:
      "[{id}] {text}\n\n理由: {reason}\n提案した人: {by}\n\n採用すると、会社のやり方になります。社員はこれを取り下げられません。",
    adopt: "採用する",
    decline: "見送る",
    /** {id} */
    adopted: "{id} を採用しました。",
    /** {id} */
    declined: "{id} を見送りました。",
    retrospect: "いま振り返りをしてもらう",
    /** Deleting from the retrospective (ADR 0079). */
    erase: "振り返りを消す",
    eraseAsk:
      "何を消しますか？ 会社のやり方を消すと、社員の指示からも消えます。消したものは戻せません。",
    /** {id} */
    eraseOne: "[{id}] を消す",
    eraseAll: "全部消す",
    eraseAllAsk:
      "会社のやり方、提案、次の振り返りまでの回数を、全部消します。戻せません。よろしいですか？",
    eraseAllYes: "全部消す",
    /** {id} */
    erased: "[{id}] を消しました。",
    erasedAll: "振り返りの記録を全部消しました。",
    autoOn: "自動の振り返り: する（社長との会話が決まった回数たまるたびに）",
    autoOff:
      "自動の振り返り: しない（「いま振り返りをしてもらう」でだけします）",
    turnOff: "自動の振り返りをやめる",
    turnOn: "自動の振り返りをする",
    /** {name} */
    retrospecting:
      "{name}に振り返りを頼みました。終わったら、{name}から報告があります。",
    /** {error} */
    failed: "（できませんでした。{error}）",
  },

  /** The company's ledgers (CO-020, ADR 0065). */
  ledger: {
    title: "台帳",
    empty:
      "まだ何も記帳されていません。「利用状況」から API の予算を入れると、ここに残高と使った分が付きます。",
    /** {vendor}, {available}, {spent} */
    head: "■ {vendor}　残り {available}／使った分 {spent}",
    /** {at}, {kind}, {amount}, {reference} */
    row: "　{at} {kind} {amount}（{reference}）",
    vendors: { anthropic: "Claude API", openai: "OpenAI API" },
    kinds: {
      opening: "はじめの残高",
      top_up_pending: "入金（確認中）",
      top_up_cleared: "入金",
      reserve: "取り置き",
      release: "取り置きを戻す",
      charge: "支払い",
      earn: "売上",
      settle: "精算",
      reversal: "取り消し",
    } as Record<string, string>,
  },

  /** The strip of plan windows and API money left (CO-016, ADR 0061). */
  usage: {
    title: "利用状況",
    /** {label}, {value}, {reset}, {note} */
    row: "・{label}：{value}{reset}\n　{note}",
    /** {at} — when a plan window starts again, local time. */
    reset: "（{at} に戻る）",
    budgetAnthropic: "Claude API の予算を入れる",
    budgetOpenai: "OpenAI API の予算を入れる",
    budgetPlaceholder: "今の残高（ドル）。例: 50",
    /** {label}, {value} */
    budgetSet:
      "{label} の予算を {value} にしました。ここから、社員が使った分を引いていきます。",
    /** {error} */
    budgetFailed: "（予算を入れられませんでした。{error}）",
    /** Shown on the strip when nothing could be asked. */
    unknown: "利用状況はまだ分かりません",
    /** Above each employee's use over the last 7 days (ADR 0161). */
    employeesTitle: "\n社員ごと（この7日）",
    /** {name}, {agency}, {turns}, {input}, {output}, {spent} */
    employeeRow:
      "・{name}（{agency}）：{turns}回・入力 {input}・出力 {output}{spent}",
    /** {usd} — what the API charged, from the ledger. */
    employeeSpent: "・API の実費 ${usd}",
  },

  /**
   * Using the company from a phone on the same Wi-Fi (CO-002, ADR 0057).
   * The PC shows a number; the phone sends it back once.
   */
  phone: {
    /** The PC's menu entry. */
    menu: "スマホをつなぐ",
    /** The phone's menu entry, before it is paired. */
    pairMenu: "PC とつなぐ",
    title: "スマホをつなぐ",
    starting: "（番号を出しています…）",
    /** {address}, {minutes} — the number is shown above it, large (ADR 0114). */
    show: "スマホのカメラでこの QR コードを読んでください。番号を打たずにつながります。\nうまく読めないときは、スマホのブラウザで {address} を開いて、上の番号を入れてください（{minutes}分間だけ使えます）。\n初めて開くと「この接続ではプライバシーが保護されません」のような警告が出ます。この PC が自分で作った証明書だからです。「詳細」から、このまま進んでください。",
    /** {addresses} — when the PC has more than one address on its networks. */
    others: "\n（つながらないときは、こちらも試してください：{addresses}）",
    noAddress:
      "この PC には、Wi-Fi のアドレスが見つかりません。PC が家の Wi-Fi（または家のネットワーク）につながっているか確かめてください。",
    devices: "つないだ端末",
    devicesEmpty: "つないだ端末はまだありません。",
    /** {label}, {date} */
    deviceRow: "・{label}（{date} につないだ）",
    /** {label}, {date} */
    revoke: "{label}（{date}）を取り消す",
    /** {label} */
    revoked:
      "{label}を取り消しました。その端末は、もう一度つなぐまで使えません。",
    ask: "この端末は、まだ社長の端末としてつながっていません。PC のオフィスでメニューの「スマホをつなぐ」を開き、出てきた6桁の番号をここに入れてください。",
    enter: "番号を入れる",
    placeholder: "PC に出ている6桁の番号",
    qrAlt: "スマホで読む QR コード",
    /** Which way the QR code opens the office (CO-077). */
    placeLan: "家の Wi-Fi から（LAN内）",
    placeTunnel: "家の外から（NetBird・LAN外）",
    /** {place} */
    switchTo: "{place}の QR に切り替える",
    copyUrl: "URLをコピー",
    /** Under the bars on the PC, under the number. {address} */
    idle: "スマホのカメラで読むと、つながります。\n{address}",
    /** Before the number, shown large next to the QR code (ADR 0114). */
    pinLabel: "番号",
    sending: "（確かめています…）",
    paired: "つながりました。この端末から社員と話せます。",
    /** {error} */
    failed: "（うまくいきませんでした。{error}）",
    atlasOnPc:
      "Mind Atlas は、いまは PC でだけ開けます。PC の前で、机の PC を使ってください。",
  },

  /**
   * What somebody is doing, by the step their run is on (CO-004). Shown under
   * the character. {place} is where it is happening.
   */
  steps: {
    thinking: "考えている",
    responding: "返事を書いている",
    reading: "{place}の棚で読んでいる",
    editing: "書いている",
    running_command: "端末でコマンドを実行中",
    browsing_web: "ネットで調べている",
    using_mcp: "{place}を使っている",
    using_tool: "道具を使っている",
    waiting_for_approval: "承認待ち",
    waiting_for_input: "質問の答えを待っている",
    unknown: "知らない作業をしている",
  },

  /** A restart booked for when everybody's hands stop (ADR 0150). */
  restart: {
    title: "再起動予約",
    ask: "AI社員の作業が全員止まった瞬間に、OpenCEOを再起動します。よろしいですか？",
    yes: "YES",
    no: "NO",
    booked:
      "再起動を予約しました。AI社員の作業が全員止まった瞬間に再起動します。\nそれまで、予定や伝言で新しい仕事は始まりません。許可を待っている仕事は、いったん止めて、再起動のあと自動で続きを始めます。",
    already:
      "再起動を予約しています。AI社員の作業が全員止まった瞬間に再起動します。予約を取り消しますか？",
    cancel: "予約を取り消す",
    keep: "このまま待つ",
    cancelled: "再起動の予約を取り消しました。",
    /** The mark over the room while it is booked. */
    mark: "再起動予約中（全員が止まったら再起動）",
    unwired: "この画面からは再起動を予約できません。",
  },
  /** The rooms inside the company, once there is more than one (ADR 0179). */
  rooms: {
    move: "部屋を移す",
    /** {name}, {room} — where they are now. */
    moveAsk:
      "{name}はいま「{room}」にいます。どの部屋へ移しますか？　記憶と控え室と仕事は、そのまま持っていきます。いまの部屋のチームからは外れます。",
    /** {name}, {room} */
    moved: "{name}は「{room}」へ移りました。",
    title: "部屋",
    /** {list} — every room, one per line, from `row` and `here`. */
    list: "{list}\n\nどの部屋へ行きますか？",
    /** {name}, {people}, {working}, {calls} — the last from `calls` or "". */
    row: "{name}：{people}人（作業中 {working}人{calls}）",
    /** {n} — what waits for the owner there. */
    calls: "・社長待ち {n}件",
    /** After the room on the screen. */
    here: " ← いまここ",
    /** {room} — a way there. */
    go: "「{room}」へ行く",
    /** {room} — for a screen reader, on the button over the room. */
    button: "いまの部屋は「{room}」。押すと部屋の一覧が出ます",
    /** {room} — for a screen reader, once there. */
    entered: "「{room}」に入りました。",
    /** {title}, {room} — what a setting of one room is called. */
    of: "{title}（{room}）",
    /** Making, naming and removing rooms. */
    settings: "部屋を作る・変える",
    settingsOne:
      "いまは部屋が1つです。部屋を作ると、社員・チーム・秘書を部屋ごとに分けられます。",
    /** {list} — every room, one per line. */
    settingsAsk: "{list}\n\n新しく作るか、変える部屋を選んでください。",
    make: "部屋を作る",
    makeAsk: "新しい部屋の名前を書いてください（20文字まで）。",
    /** {room} */
    made: "「{room}」を作りました。まだだれもいません。社員を押して「これまでの話・社員管理」の「部屋を移す」で移すか、その部屋の入口から迎えてください。秘書は、その部屋に入ってからメニューの「秘書を設定する」で決めます。",
    /** {room} */
    change: "「{room}」をどうしますか？",
    rename: "名前を変える",
    /** {room} */
    renameAsk: "「{room}」の新しい名前を書いてください（20文字まで）。",
    /** {room} — the new name. */
    renamed: "部屋の名前を「{room}」にしました。",
    remove: "部屋を消す",
    /** {room} */
    removeAsk:
      "「{room}」を消しますか？　消せるのは、社員・チーム・予定がひとつもない部屋だけです。会話の記録は残ります。",
    removeYes: "消す",
    removeNo: "やめる",
    /** {room} */
    removed: "「{room}」を消しました。",
    placeholder: "部屋の名前",
    /** {error} */
    failed: "できませんでした。{error}",
    unwired: "この画面からは部屋を作れません。",
  },
  /** Every room seen at once (ADR 0179). */
  lobby: {
    /** What is on its floor, by key. */
    pieces: { counter: "総合窓口", decisions: "判断の机", usage: "利用枠" },
    about: {
      counter:
        "総合窓口です。まだだれもいません。部屋のことは、窓か扉を押してその部屋に入り、そこの秘書に話してください。",
      /** {name} — who is at the counter now. */
      staffed:
        "総合窓口にいるのは{name}です。どの部屋の話か決まっていない頼みを受けて、部屋の秘書に回し、答えをまとめます。",
      decisions: "いま、社長を待っているものはありません。",
      usage: "利用枠は、全部の部屋で分け合います。部屋を増やしても増えません。",
    },
    /** Whoever is at the counter (CO-188). */
    counter: {
      /** {name} — under their feet. */
      feet: "{name}・総合窓口",
      choose: "窓口に立つ人を選ぶ",
      change: "窓口の人を替える",
      ask: "どの部屋の秘書でもない人から選びます。選んだ人は、部屋の席を離れて、ロビーの窓口に立ちます。",
      none: "窓口に立てる人がいません。どの部屋の秘書でもない人が要ります。先に社員を迎えてください。",
      /** {name} */
      chosen: "{name}が総合窓口に立ちました。押すと話せます。",
      stop: "窓口に人を置かない",
      stopped: "総合窓口は空きました。立っていた人は、元の部屋に戻りました。",
      /** {error} */
      failed: "（窓口の人を決められませんでした。{error}）",
    },
    /** The plans every room shares, and who used them. */
    usage: {
      /** {label}, {value}, {reset} — what is left, by agency. */
      left: "・{label}：残り {value}{reset}",
      rooms: "\n部屋ごとに使った量",
      /** {name}, {day}, {week}, {share} */
      room: "・{name}：今日 {day}／この7日 {week}{share}",
      /** {turns}, {tokens} */
      used: "{turns}回・{tokens}トークン",
      /** {percent} — of what the whole company used in those days. */
      share: "（全体の {percent}%）",
      gone: "もうない部屋",
      none: "部屋ごとの量は、まだ分かりません。",
      more: "くわしく（社員ごと・予算）",
    },
    /** What waits for the owner in every room, in one list. */
    desk: {
      /** {n} — over the desk. */
      count: "判断の机 {n}件",
      /** {n} */
      ask: "全部の部屋で、社長を待っているものが {n}件あります。急ぎが先で、あとは新しい順です。押すと開きます。",
      /** {room}, {kind}, {name}, {what}, {at} — one of them. */
      row: "{room}{kind}・{name}{what}{at}",
      room: "［{room}］",
      urgent: "急ぎ・",
      what: "「{what}」",
      at: "（{at}）",
      more: "ほか {n}件を見る",
      kinds: {
        decision: "判断",
        approval: "許可",
        question: "質問",
        reply: "返事",
        fallen: "ログイン切れ",
        credit: "派遣元の残高切れ",
        needed: "社長の操作待ち",
        missed: "始められなかった予定",
        hold: "止めてあるアカウント",
        digest: "報告",
      },
    },
    door: "ロビーの扉",
    /** {people}, {working} — in a room, on its window: short, as a phone has three side by side. */
    people: "{people}人・作業中{working}",
    /** {n} — decisions asked of the owner in a room. */
    decisions: "判断{n}",
    /** {n} — what else waits for the owner there. */
    waiting: "待ち{n}",
    whichRoom: "これは部屋ごとに決めます。どの部屋にしますか？",
  },
  /** The room made longer or shorter by whole rooms (ADR 0149). */
  room: {
    title: "部屋を拡張する",
    /** {rooms} — rooms' worth now; {people} — desks now; {max} — the most rooms. */
    ask: "いまの部屋は {rooms} 部屋ぶん（机 {people} 人分）です。何部屋ぶん拡張しますか？\n1 で1部屋ぶん下に延ばし、-1 で1部屋ぶん下の壁を上げて短くします（最大 {max} 部屋ぶん）。",
    /** {rooms} — rooms' worth now; {people} — desks now. */
    done: "部屋を {rooms} 部屋ぶん（机 {people} 人分）にしました。",
    /** {names} — whose desks, and which pieces, stand in the rows that would go. */
    desksInside: "机をそのエリアからなくしてください。\n（{names}）",
    /** {n} — employees now; {max} — desks in the shorter room. */
    tooMany:
      "机をそのエリアからなくしてください。\n社員が {n} 人いて、短くした部屋の机は {max} 人分です。",
    unwired: "この画面からは部屋の広さを変えられません。",
    /** {name} */
    desk: "{name}の机",
  },
  /**
   * Hiring. {name} is the candidate, {agency} and {tool} what was chosen,
   * {error} why it did not work.
   */
  hire: {
    role: "候補者",
    speaker: "採用",
    /** {max} — the most employed at once (ADR 0103). */
    full: "同時に雇えるのは {max} 人までです。新しく迎える前に、だれかを解雇するか、メニューの「部屋を拡張する」で部屋を広げてください。",
    begin:
      "入口に候補が来ています。話しかけて、迎える人を選んでください。気に入る人がいなければ、別の候補を呼べます。",
    redraw: "別の候補を呼ぶ",
    dismiss: "候補に帰ってもらう",
    dismissed: "候補には帰ってもらいました。",
    greet: "はじめまして、{name}です。",
    take: "この人を迎える",
    pass: "今回は見送る",
    agency: "{name}さんの派遣元（お金を払う先）を選んでください。",
    tool: "{name}さんが使う道具を選んでください。",
    /** {name} */
    model:
      "{name}さんが働くモデルを選んでください。迷ったら「既定」で大丈夫です。あとからいつでも変えられます。",
    /** {name} */
    access:
      "{name}さんがプロジェクトで作業するとき、どこまで許可なしで進めてよいですか？\n・慎重: 書き換えやコマンドのたびに聞く\n・標準: 道具の自動モードが代わりに判断し、危なそうなものだけ聞く（おすすめ）\n・任せる: 何も聞かずに進める（フルアクセス）\nあとからいつでも変えられます。",
    confirm:
      "{name}さんを、{agency} から {tool} を使う社員として迎えます。\nモデル: {model}\n承認のしかた: {access}\nよろしいですか？",
    yes: "迎える",
    no: "やめる",
    hiring: "（手続きをしています…）",
    hired: "{name}です。よろしくお願いします、社長。",
    failed: "迎えられませんでした：{error}",
    offline:
      "OpenCEO のサーバーにつながっていないので、いまは社員を迎えられません。",
  },

  /**
   * Talking with somebody the company employs. {name} is who, {reason} why
   * they cannot work right now, {error} what went wrong.
   */
  company: {
    /**
     * What somebody free says when the owner comes over: one of these, at
     * random, for the conversation (10/27: a fixed "はい、社長。" felt stiff).
     */
    greetings: [
      "ご用件は？",
      "いい天気ですね。",
      "こんにちは。",
      "お疲れさまです。",
      "何かお手伝いしましょうか？",
      "どうしました？",
      "呼びました？",
      "ちょうど手が空いたところです。",
      "今日もよろしくお願いします。",
      "お茶でも入れましょうか。",
      "何でも言ってください。",
      "ひと息つきますか？",
      "さて、何から始めましょう。",
      "いつでもどうぞ。",
      "お待ちしてました。",
      "今日の調子はどうですか？",
      "ちょっと伸びをしていました。",
      "考えごとをしていました。",
      "何か面白いこと、ありました？",
      "机の上を片付けていたところです。",
      "コーヒーが冷めちゃいました。",
      "外、寒くなってきましたね。",
      "最近、日が短くなりましたね。",
      "今日は静かですね。",
      "そろそろお昼ですか？",
      "おやつの時間ですね。",
      "眠くなる時間ですね。",
      "メモを読み返していました。",
      "次は何をしましょう。",
      "相談ごとですか？",
      "話しかけてくれてうれしいです。",
      "どんなことでも聞いてください。",
      "ちょうど社長のことを考えていました。",
      "お、来ましたね。",
      "どうぞ、座ってください。",
      "今日は何の日でしたっけ。",
      "窓の外がきれいですよ。",
      "雨、降りそうですね。",
      "風が気持ちいいですね。",
      "そろそろ季節が変わりますね。",
      "本棚の本、読みかけなんです。",
      "さっき面白い記事を見つけました。",
      "やる気は十分です。",
      "肩、凝ってませんか？",
      "水分、とってますか？",
      "今日もいい一日にしましょう。",
      "何か気になることでも？",
      "いつもありがとうございます。",
      "ちょっと散歩したい気分です。",
      "この椅子、座り心地いいんですよ。",
      "そういえば、聞いてほしいことが…いえ、あとで。",
      "準備はできてます。",
      "なんなりと。",
      "お呼びでしょうか。",
      "はーい。",
      "どうかしましたか？",
      "ちょっと考えをまとめていました。",
      "頭の体操をしていました。",
      "新しいアイデア、ありますか？",
      "今日は何を作りましょう。",
      "よければ雑談でも。",
      "何か決めることがありますか？",
      "最近どうですか？",
      "週末の予定はありますか？",
      "お昼、何にしました？",
      "甘いもの、食べたくなりますね。",
      "いい匂いがしますね。",
      "ちょっとだけ休憩していました。",
      "背筋を伸ばしました。",
      "今日の空、見ました？",
      "鳥の声が聞こえますね。",
      "静かなのもいいですね。",
      "そろそろ一区切りですか？",
      "ゆっくりいきましょう。",
      "焦らなくて大丈夫ですよ。",
      "何でも手伝いますよ。",
      "それで、どうしましょう？",
      "お手すきですか？",
      "ちょうど話したいと思っていました。",
      "今日もがんばりましょう。",
      "調子はいいです。",
      "気分転換、しますか？",
      "ひらめきを待っていました。",
      "机の配置、気に入ってます。",
      "ここ、居心地がいいですね。",
      "仕事の話でも、それ以外でも。",
      "一緒に考えましょう。",
      "まずは聞かせてください。",
      "何から話しましょうか。",
      "お久しぶりな気がします。",
      "さっきまで本を読んでいました。",
      "ちょっと眠かったです。",
      "目が覚めました。",
      "どこからでもどうぞ。",
      "今日もいろいろありそうですね。",
      "いい流れが来てる気がします。",
      "ふう、ひと段落です。",
      "何かいい知らせですか？",
      "困りごとですか？",
      "はい、どうぞ。",
    ],
    talk: "話しかける",
    /** The owner sets somebody's role (CO-017, ADR 0062). */
    role: "役割",
    roleNone: "（{name}の役割は、まだ決まっていません。）",
    /**
     * {title}, {mission}, {boss}. The role is a name tag and a boss now; what
     * everybody does is the organization table's (CO-084, ADR 0108).
     */
    roleShow:
      "役職: {title}\n仕事: {mission}\n上司: {boss}\n（仕事の分担は、メニューの「組織表」に書きます。社員は組織表を読んで動きます）",
    /** The menu's 組織表 where there is no company server to show it. */
    orgTableUnwired: "組織表は、OpenCEO の会社につながっているときに開けます。",
    permissionsUnwired:
      "権限と予定は、OpenCEO の会社につながっているときに開けます。",
    /** The menu's 頼んだこと where there is no company server to show it. */
    requestsUnwired:
      "頼んだことは、OpenCEO の会社につながっているときに開けます。",
    roleWrite: "役割を書く",
    rolePlaceholder: "1行目に役職、2行目から仕事の中身",
    roleBoss: "上司を決める",
    /** {name} */
    roleBossAsk: "{name}の上司は誰にしますか？",
    /** {name} */
    roleSet: "{name}の役割を決めました。",
    /** {error} */
    roleFailed: "（決められませんでした。{error}）",
    roleNoMission: "（まだ書かれていません）",
    /** {name} — a Claude plan employee whose Claude login is gone. */
    fallen:
      "（{name}は倒れています。Claude のログインが切れているようです。起こすと、Claude にログインし直します。）",
    /** {name} — their agency's money ran out (ADR 0178). */
    noCredit:
      "（{name}は派遣元の残高が切れていて、答えられません。入金するか、「これまでの話・社員管理」の「モデル」で別のモデルに変えてください。それまで、知らせ・定期予定・同僚の相談では起こさず、預かっておきます。入金したら、話しかけると戻ります。）",
    /** {count} — reads every unread answer at once (ADR 0178). */
    readAll: "未読 {count}件をまとめて既読にする",
    /** Over their head while they sleep. */
    snore: "Zzz…",
    /** {left}, {at} — talking in their sleep. */
    sleepTalk:
      "（むにゃ…）派遣元の枠を使い切っちゃって…あと{left}寝ます…{at}に起きます…zzz",
    sleepTalkUnknown:
      "（すやすや…）枠を使い切っちゃって…いつ起きるかは…むにゃ…わかりません…zzz",
    /** {hours}, {minutes} */
    hoursMinutes: "{hours}時間{minutes}分",
    /** {minutes} */
    minutesOnly: "{minutes}分",
    wake: "起こす",
    waking: "（起こしています…）",
    wakeHow:
      "Claude にログインし直します。スマホからでもできます。\n1. 「ログインのページを開く」で開いて、ログインします（別のタブで開きます）。\n2. 最後に出るコードをコピーして、このオフィスに戻り、下の欄に貼って送ります。ページには「Claude Code に貼ってください」と出ますが、ここに貼れば大丈夫です。\nページを開き直したときは、もう一度「起こす」を押せば、続きから貼れます。",
    openLogin: "ログインのページを開く",
    codePlaceholder: "ログインのページに出たコード",
    /** {name} */
    woke: "{name}が起きました。Claude にログインし直しました。",
    /** {error} */
    wakeFailed: "（起こせませんでした。{error}）",
    history: "これまでの話",
    /** Over the last reply, when nothing new waits (ADR 0085). */
    lastReply: "（さっきの返事）",
    /** Schedules (ADR 0085). */
    schedules: "予約",
    /** {name} */
    schedulesAsk: "{name}が、あとで言われることにしている予約です。",
    schedulesNone: "（予約はありません）",
    /** {at}, {text} */
    scheduleRow: "・{at}　{text}",
    /** {at} */
    cancelSchedule: "{at} の予約を取り消す",
    schedulePaused: "（止めています）",
    scheduleCancelled: "予約を取り消しました。",
    /** A path from a reply, copied on a phone. */
    copied: "（コピーしました）",
    sheet: "社員の記録",
    placeholder:
      "{name}に伝えること（Enterで送る・Shift+Enterで改行。スマホならキーボードのマイクで話せます）",
    /** {name} — somebody asleep: what is written waits until they wake (ADR 0110). */
    placeholderAsleep:
      "{name}はいま寝ています。伝えることを書くと、起きたときに届きます（Enterで送る・Shift+Enterで改行）",
    send: "伝える",
    /** Images sent with the words (CO-067). */
    attach: "画像",
    /** {count} — how many images go with the words; a press takes them back. */
    attached: "画像{count}枚 ✕",
    attaching: "（画像を送っています…）",
    /** {count} — the most at once. */
    attachTooMany: "画像は一度に{count}枚までです。",
    attachNotImage: "画像（PNG・JPEG・GIF・WebP）だけを添付できます。",
    attachTooLarge: "画像が大きすぎます。1枚 8MB までです。",
    cancel: "やめる",
    sent: "（{name}に伝えました。返事を待っています…）",
    /** {name} — said while they were busy; it waits (ADR 0078). */
    queued:
      "（{name}はいま手がふさがっています。預かったので、いまの仕事が終わったら伝わります。）",
    /** {name} — said while they were asleep; it waits until they wake (ADR 0110). */
    queuedAsleep:
      "（{name}はいま寝ています。預かったので、利用枠が戻って起きたら伝わります。）",
    /** The conversation over the whole office, and back (ADR 0110). */
    widen: "広げる",
    narrow: "戻す",
    /** The owner's own employee settings, behind one button (ADR 0078). */
    /** これまでの話 is inside it (ADR 0096). */
    manage: "これまでの話・社員管理",
    /** {name} */
    manageAsk: "{name}について、何をしますか？",
    rename: "名前を変える",
    /** {name} */
    renamePlaceholder: "{name}の新しい名前（1〜20文字）",
    /** {old}, {name} */
    renamed: "{old}は、これから{name}です。",
    /** {error} */
    renameFailed: "（名前を変えられませんでした。{error}）",
    access: "承認のしかた",
    /** {name}, {level} */
    accessAsk:
      "{name}がプロジェクトで作業するとき、どこまで許可なしで進めてよいですか？　いま: {level}\n・慎重: ファイルの書き換えやコマンドのたびに許可を求めます。\n・標準: 道具の安全な自動モードが代わりに判断し、危なそうなものだけ許可を求めます（おすすめ）。\n・任せる: 何も聞かずに進めます。フォルダの外にも手が届くので、信頼できるときだけ。\n話しかけるだけのときは、どれでもファイルを読むだけです。あとからいつでも変えられます。",
    accessLevels: {
      careful: "慎重（毎回聞く）",
      standard: "標準（代理承認）",
      trusted: "任せる（フルアクセス）",
    },
    /** {name}, {level} */
    accessSet: "{name}の承認のしかたを「{level}」にしました。",
    /** Under the name of somebody on leave (ADR 0080). */
    onLeaveWord: "休職中",
    /** How hard somebody thinks, set by the owner (ADR 0080). */
    /**
     * Waiting employees and autonomous employees (ADR 0153): whether OpenCEO
     * wakes somebody, how often, and where it stops.
     */
    autonomy: "自律",
    /** {name}, {interval} */
    autonomyOff:
      "{name}は指示待ち社員です。話しかけたときと、頼まれたときだけ動きます。\n自律的社員にすると、OpenCEO が{interval}ごとに起こし、役割に向けて一歩ずつ進めます。進んだことは、朝と夜の報告に1行で出ます。\n起こす言葉は社長の承認ではありません。公開・送信・支払い・削除は、今までどおり許可を待ちます。",
    /** {name}, {interval}, {tokens}, {spent}, {quiet}, {done}, {last} */
    autonomyOn:
      "{name}は自律的社員です。\n起こす間隔: {interval}（進めることがなければ、間隔を延ばします）\n1日の上限: {tokens} トークン（今日 {spent}）\n起こさない時間: {quiet}\n完了の条件: {done}\n最後の報告: {last}",
    /** After either: the role is what an autonomous employee works toward. */
    autonomyNoRole:
      "\n（役割がまだ決まっていません。先に「役割」を書くと、起きたときに何を進めるかが分かります）",
    autonomyStart: "自律的社員にする",
    autonomyStop: "指示待ち社員に戻す",
    autonomyInterval: "間隔を変える",
    autonomyTokens: "1日の上限を変える",
    autonomyQuiet: "起こさない時間を変える",
    autonomyDone: "完了の条件を書く",
    autonomyBack: "もどる",
    /** {name}, {interval} */
    autonomyIntervalAsk:
      "{name}を、どのくらいの間隔で起こしますか？　いま: {interval}",
    /** {name}, {tokens} */
    autonomyTokensAsk:
      "{name}の1日の上限は、何トークンにしますか？　いま: {tokens}\nその日に測れた使用量がここに届くと、次の日まで起こしません。",
    /** {name}, {quiet} */
    autonomyQuietAsk: "{name}を起こさない時間帯は？　いま: {quiet}",
    autonomyQuietNone: "なし",
    autonomyDonePlaceholder:
      "何ができたら完了か（例: 一覧のページが公開できる状態になっている）",
    autonomyDoneNone: "（まだ書かれていません）",
    autonomyLastNone: "（まだありません）",
    /** {error} */
    autonomyFailed: "（変えられませんでした。{error}）",
    effort: "考える深さ",
    /** {name}, {effort} */
    effortAsk:
      "{name}は、どのくらい深く考えて働きますか？　いま: {effort}\n深いほど丁寧ですが、時間と使用量がかかります。{name}が自分で変えることもあります。",
    effortDefault: "既定",
    /** {name}, {effort} */
    effortSet: "{name}の考える深さを「{effort}」にしました。",
    /** {error} */
    effortFailed: "（変えられませんでした。{error}）",
    /** Leave and dismissal (ADR 0080). */
    leave: "休職させる",
    back: "復職させる",
    /** {name} */
    leaveDone:
      "{name}は休職しました。席には残りますが、話しかけたり仕事を頼んだりはできません。",
    /** {name} */
    backDone: "{name}が復職しました。",
    dismiss: "解雇する",
    /** {name} */
    dismissAsk:
      "{name}を解雇しますか？　オフィスからいなくなり、担当と役割も外れます。記憶と会話の記録は、元社員として残ります。",
    dismissYes: "解雇する",
    /** {name} */
    dismissAgain: "本当に{name}を解雇しますか？　元には戻せません。",
    dismissFinal: "はい、解雇します",
    /** {name} */
    dismissed: "{name}を解雇しました。",
    /** {error} */
    staffFailed: "（できませんでした。{error}）",
    /** Choosing the model somebody runs on, any time (ADR 0079). */
    model: "モデル",
    /** {name}, {model} */
    modelAsk:
      "{name}は、どのモデルで働きますか？　いま: {model}\n次の仕事や会話から、そのモデルになります。あとからいつでも変えられます。",
    /** {detail} — why only the default is offered. */
    modelOnlyDefault: "\n（{detail}）",
    /** {name}, {model} */
    modelSet:
      "{name}のモデルを「{model}」にしました。次から、このモデルで働きます。",
    /** {error} */
    modelFailed: "（モデルを変えられませんでした。{error}）",
    /** While the list is being read. */
    modelLoading: "（モデルの一覧を読んでいます…）",
    /** {error} */
    accessFailed: "（変えられませんでした。{error}）",
    /** A word under somebody, for what they are up to (ADR 0078). */
    status: {
      working: "作業中…",
      /**
       * The talk ended and work they took is about to start (11/07): not
       * free, so the owner need not say it again.
       */
      starting: "作業を始めます…",
      replied: "返事あり",
      waiting: "許可待ち",
      resting: "仮眠中",
      fallen: "倒れた",
      /** Their agency's money ran out (ADR 0178). */
      noCredit: "残高切れ",
      idle: "待機中",
      /** Something still open after the talk ended (ADR 0104). */
      open: "結果待ち",
      needsOwner: "社長の操作待ち",
    },
    /** What is still open for somebody (ADR 0104). */
    pending: {
      title: "まだ終わっていないこと:",
      /** {who}, {what} */
      colleague: "{who}が作業中（{what}）",
      asked: "{who}の手が空いたら相談を伝えます（{what}）",
      /** {who} */
      result: "{who}の結果が届いています（手が空いたら受け取ります）",
      /** {count} */
      queued: "預かっている話が{count}件",
      /** {at}, {what} */
      schedule: "{at}に予約（{what}）",
      /** {project}, {who} */
      foundation: "「{project}」の順番待ち（いま{who}が使っています）",
      someone: "ほかの社員",
      /** {what} */
      waiting: "待っていること: {what}",
      owner: "社長にお願い: {what}",
      /** {at} */
      next: "（次に見るのは{at}）",
      /**
       * {at}, {what} — a wait possibly out of date (CO-108): not a call to
       * the owner.
       */
      stale:
        "{at}に書いた待ちメモ（そのあと本人が書き直していないので、もう終わっているかもしれません）: {what}",
      unknown: "（このオフィスの知らない待ち）",
    },
    /** {at} — over somebody asleep: when they wake. */
    wakeAt: "{at}に起きる",
    wakeUnknown: "起きる時刻は不明",
    thinking: "（{name}は考えています…）",
    unreachable: "（{name}はいま働けません。{reason}）",
    failed: "（うまくいきませんでした。{error}）",
    /** Stopping somebody at once (ADR 0114). */
    stop: "■ 止める",
    stopping: "（止めています…）",
    /** {name} */
    stopped:
      "（{name}を止めました。続けるときは、もう一度話しかけてください。前の話の続きから聞きます）",
    /** {error} */
    stopFailed: "（止められませんでした。{error}）",
    historyEmpty: "まだ話したことはありません。",
    owner: "社長",
    /** Who delivered a note in the history (CO-066); never the owner. */
    fromOpenceo: "OpenCEO",
    fromPublisher: "Publisher",
    /** {total} — how many entries the memory holds altogether. */
    historyMore:
      "（記憶は全部で {total} 件あります。ここには最近の分だけ出しています。）",
    loading: "（読み込んでいます…）",
    /** {tool}, {agency}, {model}, {memory}, {tokens} */
    record:
      "道具: {tool}／派遣元: {agency}／モデル: {model}／記憶: {memory} 件／使ったトークン: {tokens}",
    defaultModel: "派遣元の既定",
    unknownTokens: "未確認",
    /** After the tokens: runs that reported nothing (ADR 0112). {count} */
    unmeasuredTokens: "（ほかに未計測 {count} 回）",
    unread: "（新しい返事があります）",
    /** Under somebody whose reply has not been read. */
    unreadLabel: "返事があります",
    /** Put before a busy employee's words: what their run is doing. {doing} */
    now: "（いま：{doing}）\n",
    /** How a conversation ended, in the log. */
    turn: {
      starting: "…",
      running: "…",
      completed: "→ 返事あり",
      failed: "→ うまくいかなかった",
      stopped: "→ 社長が止めた",
    },
  },

  /**
   * The activities an employee can be in.
   *
   * `label` names the state under the character and in the event log; `say` is
   * what they answer when spoken to. States handled by a conversation below
   * have no `say` of their own.
   */
  activities: {
    idle: {
      label: "手が空いている",
      say: "手が空いています。仕事を割り当ててください。",
    },
    reading: {
      label: "資料を読んでいる",
      say: "過去の判断を読み直しています。似た失敗が二度ないように。",
    },
    typing: {
      label: "コードを書いている",
      say: "いま手を動かしています。区切りがついたら報告します。",
    },
    running_command: {
      label: "コマンドを実行中",
      say: "コマンドを流しています。結果はそのままイベントに残ります。",
    },
    building: { label: "ビルド中" },
    waiting_for_approval: { label: "承認待ち" },
    carrying_artifact: {
      label: "成果物を運んでいる",
      say: "公開待ちの成果物を預かっています。公開はまだできません。実際に外へ出す実行層がこのプロトタイプには繋がっていないためです。",
    },
    finished: {
      label: "作業完了",
      say: "さっきの分は終わりました。次はどうしますか。",
    },
    failed: {
      label: "失敗して止まっている",
      say: "失敗しました。勝手にやり直さず、指示を待っています。",
    },
    native_request_result: { label: "依頼結果を確認" },
    native_request_failed: { label: "依頼の受付に失敗" },
    native_request_unknown: { label: "依頼の結果不明・再送禁止" },
    starting: {
      label: "取りかかっている",
      say: "いま始めたところです。まだ具体的な作業には入っていません。",
    },
    thinking: {
      label: "考えている",
      say: "どう進めるか考えています。考えの中身はここには出しません。",
    },
    responding: {
      label: "返事を書いている",
      say: "返事を書いています。文章そのものは Mind Atlas の方で読めます。",
    },
    using_tool: {
      label: "道具を使っている",
      say: "道具を使って調べたり操作したりしています。",
    },
    waiting_for_input: {
      label: "質問の答え待ち",
      say: "質問をして、答えを待っています。答えるのは Mind Atlas からです。",
    },
    unavailable: {
      label: "今は働けない",
      say: "いまは働けません。理由は社員の記録に出ています。",
    },
  },

  /** The follow-up every employee offers. {label} is the activity, {count} the events folded into it. */
  detail: {
    choice: "状況をくわしく",
    say: "現在の状態は「{label}」です。この表示はイベント {count} 件を畳んだ結果で、私の自己申告ではありません。",
  },

  /** Asking for permission to spend. {title}, {cost} */
  approval: {
    /** What the office is being asked to approve. */
    title: "本番ビルドの実行",
    ask: "{title} の許可がほしいです。見込み費用は {cost} クレジット。承認をもらうまで手は止めます。",
    approve: "承認する",
    approved: "ありがとうございます。ビルドを始めます。",
    deny: "却下する",
    denied: "了解です。手を止めて次の指示を待ちます。",
  },

  /** Handing over what a build produced. */
  build: {
    ask: "ビルドが通りました。成果物を受け取りますか。",
    take: "成果物を受け取る",
    taken: "お渡ししました。次の指示をお待ちします。",
  },

  /** The choice that is deliberately dead, because nothing is connected. */
  publish: { blocked: "公開する（未接続）" },

  /**
   * The office while it overlays Mind Atlas (ADR 0044).
   *
   * Everything shown is read from Mind Atlas and nothing here can change it,
   * so the lines say where to go to act instead of offering a choice that
   * would only move the picture.
   */
  overlay: {
    /** Appended to whatever somebody says while the office only observes. */
    note: "（Mind Atlas での実際の作業を読み取って表示しています。指示・承認・回答は Mind Atlas から行ってください。）",
    /** The credits row, which the ledger does not fill for observed work. */
    credits: "—（台帳は未接続）",
    /**
     * How somebody is paid for, by provider and the auth mode Mind Atlas
     * records. The plan is not named because Mind Atlas does not record it.
     */
    agencies: {
      "claude.subscription": "Claude サブスクリプション（プラン不明）",
      "claude.api": "Anthropic API（従量課金）",
      "codex.unrecorded": "Codex（支払い方の記録なし）",
      "codex.subscription": "Codex サブスクリプション（プラン不明）",
      "codex.api": "OpenAI API（従量課金）",
    },
    /** {provider} — any other combination, with nothing recorded. */
    agency: "{provider}（支払い方の記録なし）",
    /** {provider}, {authMode} — any other combination that recorded a mode. */
    agencyRecorded: "{provider}（{authMode}・プラン不明）",
    /** {provider} — a run that recorded no model name. */
    defaultModel: "{provider} の既定モデル（モデル名の記録なし）",
  },

  /**
   * The menu.
   *
   * `screens` names each screen's heading, `rows` the labels down the left of
   * an information sheet, and `hint` the line along the bottom of the frame.
   */
  menu: {
    /** The button on the room that opens the menu. */
    open: "メニュー",
    /** The button along the bottom of the frame. */
    backButton: "戻る",
    closeButton: "閉じる",
    hint: "A 決定　B もどる",
    hintRoot: "A 決定　B とじる",
    /** Shown on a screen with nothing to choose, where A also goes back. */
    back: "A / B もどる",
    /** Shown on a 図鑑 sheet, where left and right leaf through the catalogue. */
    hintEntry: "← → 前後のページ　A / B もどる",
    /** Where a sheet sits in the whole catalogue. {n} of {total} */
    page: "{n} / {total}",
    empty: "まだ何もありません。",
    /** The count beside a 図鑑 list. {n} */
    count: "{n} 件",
    /** Shown beside somebody holding more than one run. {n} */
    holding: "（{n}件）",
    /** An amount of the game's own currency. {n} */
    credits: "{n} クレジット",
    unassigned: "未割り当て",
    unverified: "未確認",
    unchecked: "確認していません",
    fictional: "架空",
    screens: {
      staff: "AI従業員",
      company: "会社情報",
      services: "契約サービス",
      catalogue: "図鑑",
      agencies: "派遣元",
    },
    /** Headings inside a 図鑑 sheet. */
    sections: {
      agencies: "派遣元（お金の出どころ）",
      equipment: "設備",
      facts: "わかっていること",
      stats: "パラメータ",
      about: "説明",
    },
    /** How a plan is paid for. */
    billing: { monthly: "定額", metered: "従量課金" },
    /** How hard one persona is trying. Never a second persona (ADR 0038). */
    effort: { low: "抑えめ", medium: "ふつう", high: "全力", max: "限界まで" },
    /** Said under the parameter bars, because these are not measurements. */
    statsNote:
      "パラメータはこの作品での評価です。ベンチマークの転記ではありません。data/catalogue.ts で調整できます。",
    rows: {
      name: "会社名",
      agency: "派遣元",
      billing: "支払い方",
      effort: "力の入れ方",
      place: "いる場所",
      approval: "承認待ち",
      running: "進行中の作業",
      busy: "手が回っていない",
      none: "なし",
      kind: "種別",
      released: "登場",
      source: "出典",
      role: "役割",
      boss: "上司",
      activity: "いまの状態",
      model: "使用モデル",
      note: "メモ",
      day: "Day",
      credits: "クレジット",
      artifacts: "成果物",
      headcount: "従業員数",
      events: "イベント",
      status: "契約状態",
      budget: "社内予算",
      provider: "提供元",
      category: "分類",
      checked: "確認日",
      cost: "実費",
      link: "接続",
      tool: "道具",
      memory: "記憶",
      tokens: "使ったトークン",
      reason: "働けない理由",
      hired: "入社",
      bridge: "Mind Atlas",
      employees: "社員数",
      working: "考え中の社員",
      talks: "会話の回数",
    },

    /**
     * What the office says about where its events came from.
     *
     * A disconnection is not an event and must never be drawn as one, so it is
     * stated in words instead. The office showing a fixture while looking
     * connected would be the one lie that makes every other number worthless
     * (INV-002).
     */
    link: {
      live: "接続中",
      connecting: "接続中…",
      /** {n} — which attempt this is. */
      retrying: "再接続中…（{n}回目）",
      offline: "接続なし",
      /** Appended to 接続なし when the office is showing the written opening. */
      scripted: "接続なし・台本を再生中",
      /** Connected, and the office is only reading Mind Atlas (ADR 0044). */
      observing: "Mind Atlas を読み取り中（読み取り専用）",
      /** The company is reachable and so is the Mind Atlas bridge. */
      company: "Mind Atlas とつながっています",
      /**
       * Conversations are played back from recordings, not answered by a
       * bridge (CO-003). Shown instead of `company`, so a recording never
       * passes for an employee who answered.
       */
      companyRecorded: "録画を再生中（本物の社員は答えていません）",
      /** The company is reachable but the bridge is not. */
      companyNoBridge: "Mind Atlas のブリッジが起動していません",
      /** OpenCEO's own server did not answer. */
      companyOffline: "OpenCEO のサーバーに届きません",
      companyConnecting: "会社の記録を読んでいます…",
      /**
       * The same states in a word or two, for the mark on the room itself.
       * Nothing is shown for a live connection that is working.
       */
      short: {
        recorded: "録画を再生中",
        scripted: "台本を再生中",
        observing: "読み取り専用",
        noBridge: "ブリッジ停止中",
        offline: "未接続",
        connecting: "接続中…",
      },
      reasons: {
        BRIDGE_UNREACHABLE: "Mind Atlas のブリッジに届きません",
        BRIDGE_REFUSED: "Mind Atlas が読み取りを断りました",
        UNREADABLE: "Mind Atlas の応答を読めませんでした",
        RUN_UNKNOWN: "その run は見つかりません",
        NOT_AUTHORIZED: "権限がありません",
        STREAM_UNAVAILABLE: "配信が利用できません",
        CONNECTION_LOST: "接続が切れました",
        CLOSED_BY_SERVER: "サーバーが接続を閉じました",
        RETRIES_EXHAUSTED: "再接続をあきらめました",
      },
    },
    /**
     * The 図鑑's AIモデル, built from the bridge's lists (ADR 0158). Nothing
     * here names a model: the names come from the bridge.
     */
    models: {
      name: "AIモデル",
      note: "社員のモデルを選ぶ画面と同じ、Mind Atlas のブリッジの一覧です。図鑑を開くたびに読み直します。",
      loading: "一覧を読んでいます…",
      unavailable: "いまは一覧を取れません。",
      /** {detail} — why, as the server said it. */
      why: "いまは一覧を取れません（{detail}）",
      /** The office has no company server to ask (the fixture, the overlay). */
      offline: "いまは一覧を取れません（会社のサーバーにつながっていません）。",
      /** Beside an agency whose list is empty. */
      none: "一覧なし",
      kind: "AIモデル",
      modelId: "モデルID",
      efforts: "力の入れ方の段階",
      noEfforts: "段階なし",
      price: "料金",
      priceUnknown: "料金未登録",
      /** Dollars per million tokens. {input} {output} {read} {write} */
      priceMetered:
        "入力 ${input}・出力 ${output}（100万トークンあたり。キャッシュ読み ${read}・書き込み ${write}）",
      priceMonthly: "月額プランの枠で使う（トークンごとの請求なし）",
      priceNone: "このPCで動く（料金なし）",
      /** {source} {checked} */
      priceSource: "{source}（{checked} 確認）",
      isDefault: "この派遣元の既定のモデル",
      /** {version} */
      needsUpdate: "Claude Code {version} 以上が必要",
      source: "Mind Atlas のブリッジ（モデルを選ぶ画面と同じ一覧）",
      priceFrom: "料金の出典",
      about:
        "モデル名と力の入れ方はブリッジが返したままです。料金は料金表に同じモデルIDがあるときだけ出し、ないときは「料金未登録」と出します。",
    },
    /** Said at the foot of anything showing outside services. */
    caveat:
      "数値は未確認です。公式の情報で確認してから data/catalogue.ts に入れてください。",
  },

  /** Characters who only talk. Each list is said in turn, then repeats. */
  people: {
    saki: [
      "北のあの建物がOpenCEOの事務所だよ。ドアから入れば、中で働いているところが見られる。",
      "この道、東の家までつながってる。町の端は木で塞がってるけどね。",
    ],
    gen: [
      "うちの戸は開かないよ。中を作っていないからね。開くのは事務所のドアだけだ。",
      "外は画面より広い。歩けば景色のほうが動く。",
    ],
    mio: [
      "この花畑、柵の南側だけ開いてるんだ。",
      "事務所の人、ときどき荷物を持って出てくるよ。",
    ],
    touji: [
      "南の立て札に書いてあるとおり、この先はまだ何もない。",
      "会社のことは私にはわからん。中の人に聞いてくれ。",
    ],
  },
};
