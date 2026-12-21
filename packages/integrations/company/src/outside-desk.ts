import type { HiredEmployee } from "@openceo/domain";
import type { CompanyRecords } from "./records.ts";
import type { TurnView } from "./types.ts";
import { DEFAULT_ROOM } from "./rooms.ts";
import { OWNER_SPEAKER, COMPANY_SPEAKER } from "./conversation.ts";
import { OutsideFolder } from "./outside-folder.ts";
import {
  placing,
  requestsFrom,
  settleOutside,
  type OutsideRequest,
} from "./outside.ts";

/** One writer for the mailbox journal, including simultaneous polls and hires. */
export class OutsideDesk {
  private tail = Promise.resolve();
  private readonly folder: OutsideFolder;
  private readonly store: CompanyRecords;
  private readonly now: () => Date;
  constructor(
    store: CompanyRecords,
    now: () => Date,
    folder = new OutsideFolder(),
  ) {
    this.store = store;
    this.now = now;
    this.folder = folder;
  }
  serial<T>(action: () => Promise<T>): Promise<T> {
    const work = this.tail.then(action);
    this.tail = work.then(
      () => undefined,
      () => undefined,
    );
    return work;
  }
  async prepare(path: string) {
    const excluded = [
      ...(this.store.dataDir ? [this.store.dataDir] : []),
      ...(await this.store.projects()).map((p) => p.folder),
      ...(await this.store.employees()).flatMap((p) =>
        p.mailbox ? [p.mailbox] : [],
      ),
    ];
    return this.folder.prepare(path, excluded);
  }
  private async requests() {
    return requestsFrom(await this.store.companyRecord("outside-requests"));
  }
  private save(list: OutsideRequest[]) {
    return this.store.saveCompanyRecord("outside-requests", list);
  }
  async place(profile: HiredEmployee, turn: TurnView) {
    const list = await this.requests();
    const request = placing(
      turn.id,
      profile.id,
      profile.room ?? DEFAULT_ROOM,
      this.now(),
    );
    // Keep the request before publishing it. No bridge run exists to adopt.
    const receipt: TurnView = {
      ...turn,
      status: "completed",
      reply: "受け箱に入れました。",
      finishedAt: this.now().toISOString(),
    };
    await this.store.saveTurn({
      ...receipt,
      status: "failed",
      reply: "",
      error: "受け箱への配置を確認できません。",
    });
    list.push(request);
    await this.save(list);
    try {
      await this.folder.place(profile.mailbox!, turn.id, turn.said);
    } catch {
      list[list.length - 1] = { ...request, state: "failed" };
      await this.save(list);
      return (await this.store.turn(turn.id))!;
    }
    await this.store.saveTurn(receipt);
    list[list.length - 1] = { ...request, state: "placed" };
    await this.log(receipt);
    await this.save(list);
    return receipt;
  }
  private async log(turn: TurnView) {
    const answer = Boolean(turn.outsideRequestId);
    const from = answer
      ? turn.employeeId
      : (turn.from ?? (turn.system ? COMPANY_SPEAKER : OWNER_SPEAKER));
    const to = answer ? (turn.from ?? OWNER_SPEAKER) : turn.employeeId;
    const text = answer ? turn.reply || turn.error : turn.said;
    if (
      !(await this.store.memory(turn.employeeId)).some(
        (e) => e.turnId === turn.id,
      )
    ) {
      const speaker =
        turn.from && !answer ? await this.store.employee(turn.from) : null;
      await this.store.remember(turn.employeeId, {
        turnId: turn.id,
        text,
        ...(answer
          ? turn.error
            ? { kind: "note", from: "OpenCEO" }
            : { kind: "self" }
          : turn.from
            ? { kind: "colleague", from: speaker?.name ?? "同僚" }
            : turn.system
              ? { kind: "note", from: "OpenCEO" }
              : { kind: "owner" }),
      });
    }
    if (
      !(await this.store.companyLog(Infinity)).some((e) => e.turnId === turn.id)
    ) {
      await this.store.appendLog({
        from: answer && turn.error ? COMPANY_SPEAKER : from,
        to: answer && turn.error ? turn.employeeId : to,
        text,
        turnId: turn.id,
        ...(turn.source?.origin === "schedule"
          ? { via: "schedule" as const }
          : {}),
      });
    }
  }
  async poll() {
    const list = await this.requests();
    for (const [index, r] of list.entries()) {
      if (r.recorded || r.state === "failed") continue;
      const profile = await this.store.employee(r.employeeId);
      if (
        !profile?.mailbox ||
        profile.tool !== "outside" ||
        (profile.room ?? DEFAULT_ROOM) !== r.room
      )
        continue;
      const receipt = await this.store.turn(r.id);
      if (!receipt || receipt.employeeId !== profile.id) continue;
      if (r.state === "placing") {
        if (
          !(await this.folder.placed(profile.mailbox, r.id).catch(() => false))
        ) {
          if (this.now().toISOString() >= r.deadline) {
            list[index] = { ...r, state: "failed" };
            await this.save(list);
          }
          continue;
        }
        await this.store.saveTurn({
          ...receipt,
          status: "completed",
          reply: "受け箱に入れました。",
          error: "",
        });
        await this.log(receipt);
        list[index] = { ...r, state: "placed" };
        await this.save(list);
        continue;
      }
      // A durable turn is the consumption marker even if interrupted before
      // appending the conversation or notifying the colleague.
      const id = "outside-" + r.id;
      let result = await this.store.turn(id);
      if (!result) {
        const now = this.now();
        const reply =
          now.toISOString() >= r.deadline
            ? null
            : await this.folder.answer(profile.mailbox, r.id).catch(() => null);
        const next = settleOutside(r, this.now(), reply !== null);
        if (!next.endedAt) continue;
        this.folder.forget(r.id);
        result = {
          id,
          employeeId: profile.id,
          outsideRequestId: r.id,
          said: receipt.said,
          runId: null,
          system: true,
          ...(receipt.from ? { from: receipt.from } : {}),
          source: { origin: "colleague", parentTurnId: r.id },
          startedAt: next.endedAt,
          finishedAt: next.endedAt,
          status: next.state === "answered" ? "completed" : "failed",
          reply: next.state === "answered" ? (reply ?? "") : "",
          error:
            next.state === "expired" ? "受け箱の回答期限が過ぎました。" : "",
        };
        await this.store.saveTurn(result);
      }
      await this.log(result);
      if (result.from) {
        const asker = await this.store.employee(result.from);
        if (asker && (asker.room ?? DEFAULT_ROOM) === r.room) {
          const notices = await this.store.notices();
          if (
            !notices.some((n) => n.id === id) &&
            !(await this.store.turnsOf(asker.id)).some((t) => t.noticeId === id)
          ) {
            await this.store.saveNotices([
              ...notices,
              {
                id,
                to: asker.id,
                turnId: id,
                tries: 0,
                notBefore: this.now().toISOString(),
              },
            ]);
          }
        }
      }
      list[index] = {
        ...r,
        state: result.status === "completed" ? "answered" : "expired",
        endedAt: result.finishedAt!,
        recorded: true,
      };
      await this.save(list);
    }
  }
}
