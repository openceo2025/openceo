/**
 * The menu.
 *
 * `items` is the top level, in order. `screen` names the screen the engine
 * opens when the item is chosen; only those five names exist, so a new kind of
 * screen needs engine work, but renaming, reordering or removing an item is
 * done here alone.
 *
 * The frame is never stacked. Choosing an item replaces what the same frame is
 * showing, and B walks back up the same way it came down.
 */
export const MENU = {
  title: "メニュー",
  items: [
    { screen: "staff", label: "AI従業員" },
    { screen: "company", label: "会社情報" },
    { screen: "services", label: "契約サービス" },
    { screen: "catalogue", label: "図鑑" },
  ],
};

/**
 * The menu in the owner's room.
 *
 * Who works here is whoever the owner hired, so the first entry lists them and
 * the second is how somebody new is brought in. `hire` is not a screen: the
 * engine closes the frame and calls the candidates into the room instead.
 */
/**
 * The menu in the child's room (ADR 0091). It is short on purpose: the room
 * has one employee, one Roblox folder, and nothing to hire, configure or
 * publish. Everything the owner's menu does to the company is absent here,
 * and the server refuses those requests even if one is sent by hand.
 */
export const CHILD_MENU = {
  title: "メニュー",
  items: [
    { screen: "staff", label: "AI社員" },
    { screen: "log", label: "会話ログ" },
    { screen: "icons", label: "アイコンの意味" },
    { screen: "notify", label: "通知を受け取る" },
  ],
};

export const COMPANY_MENU = {
  title: "メニュー",
  items: [
    { screen: "secretary", label: "秘書を設定する" },
    { screen: "staff", label: "AI社員" },
    { screen: "projects", label: "プロジェクト" },
    { screen: "broadcast", label: "全員に話す" },
    { screen: "log", label: "会話ログ" },
    { screen: "ledger", label: "台帳" },
    { screen: "improve", label: "振り返りと提案" },
    // The organization table replaced the role tree (CO-084, ADR 0108).
    { screen: "orgTable", label: "組織表" },
    // Each employee's permissions and every schedule (ADR 0109).
    { screen: "permissions", label: "権限と予定" },
    // What the owner asked of whom, and what became of it (CO-093, ADR 0116).
    { screen: "requests", label: "頼んだこと" },
    // What the secretary kept from the owner's desk (ADR 0171).
    { screen: "kept", label: "預かった報告" },
    // Small decisions that went on unanswered (ADR 0175).
    { screen: "defaulted", label: "既定で進めた判断" },
    { screen: "icons", label: "アイコンの意味" },
    { screen: "notify", label: "通知を受け取る" },
    // The room's PC went (CO-078): Mind Atlas opens from here, on the PC.
    { screen: "atlas", label: "Mind Atlas を開く" },
    { screen: "hire", label: "社員を迎える" },
    // The room made longer or shorter, a whole room at a time (ADR 0149).
    { screen: "roomSize", label: "部屋を拡張する" },
    // Rooms made, named and removed (ADR 0179).
    { screen: "rooms", label: "部屋を作る・変える" },
    // A restart for when everybody's hands stop (ADR 0150).
    { screen: "restartReserve", label: "再起動予約" },
    { screen: "agencies", label: "派遣元" },
    { screen: "company", label: "会社情報" },
    { screen: "catalogue", label: "図鑑" },
  ],
};
