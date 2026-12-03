"use client";

import { useCallback, useEffect, useState } from "react";

interface TicketRow {
  id: number;
  sn: string;
  status: string;
  locale: string | null;
  appVersion: string | null;
  lastMessageAt: string;
  lastStaffReplyAt: string | null;
  lastMessage: string;
  lastAuthor: string | null;
  userMessages: number;
}

interface Detail {
  ticket: {
    id: number;
    sn: string;
    status: string;
    locale: string | null;
    appVersion: string | null;
    ip: string | null;
    createdAt: string;
    lastStaffReplyAt: string | null;
    messages: Array<{ id: number; author: string; content: string; grantId: number | null; createdAt: string }>;
  };
  quota: {
    freeTotal: number;
    freeUsed: number;
    paidTotal: number;
    paidUsed: number;
    freeRemaining: number;
    paidRemaining: number;
    blocked: boolean;
    provisioned: boolean;
    firmware: string | null;
    boardModel: string | null;
  } | null;
  grants: Array<{ id: number; kind: string; amount: number; reason: string; operator: string | null; createdAt: string }>;
}

const inputClass =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";
const btnClass = "rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50";
const primaryClass = "rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50";

const STATUS_TEXT: Record<string, string> = { OPEN: "待回复", REPLIED: "已回复", CLOSED: "已关闭" };

export function AiTicketManager() {
  const [rows, setRows] = useState<TicketRow[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [content, setContent] = useState("");
  const [grant, setGrant] = useState({ on: false, kind: "PAID", amount: "10", reason: "" });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadList = useCallback(async () => {
    const params = new URLSearchParams({ page: "1", pageSize: "50" });
    if (status) params.set("status", status);
    const res = await fetch(`/api/admin/ai/tickets?${params}`);
    if (!res.ok) {
      setError(res.status === 401 ? "登录已过期，请重新登录后台" : `会话列表加载失败（${res.status}）`);
      return;
    }
    const data = await res.json();
    setRows(data.list);
    setWaiting(data.waiting);
    setSelected((current) => current ?? data.list[0]?.id ?? null);
  }, [status]);

  const loadDetail = useCallback(async () => {
    if (!selected) {
      setDetail(null);
      return;
    }
    const res = await fetch(`/api/admin/ai/tickets/${selected}`);
    if (!res.ok) {
      setError(res.status === 401 ? "登录已过期，请重新登录后台" : `会话详情加载失败（${res.status}）`);
      return;
    }
    setDetail(await res.json());
  }, [selected]);

  useEffect(() => {
    void loadList();
  }, [loadList]);
  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function reply() {
    setError("");
    setNotice("");
    const res = await fetch(`/api/admin/ai/tickets/${selected}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        content,
        grant: grant.on
          ? { kind: grant.kind, amount: Number(grant.amount), reason: grant.reason || "客服工单赠送" }
          : undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "回复失败");
      return;
    }
    setContent("");
    setGrant({ on: false, kind: "PAID", amount: "10", reason: "" });
    setNotice(
      data.balanceAfter !== null
        ? `已回复，${grant.kind === "FREE" ? "免费" : "充值"}额度剩 ${data.balanceAfter} 次`
        : "已回复",
    );
    void loadDetail();
    void loadList();
  }

  async function changeStatus(next: string) {
    setError("");
    const res = await fetch(`/api/admin/ai/tickets/${selected}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: next }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "更新状态失败");
      return;
    }
    void loadDetail();
    void loadList();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">AI 客服工单</h1>
        <p className="mt-1 text-sm text-gray-500">待回复 {waiting} 条。回复时可以顺带加次数，加的次数会同时记进额度流水。</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3">
          <select className={inputClass} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部会话</option>
            <option value="OPEN">待回复</option>
            <option value="REPLIED">已回复</option>
            <option value="CLOSED">已关闭</option>
          </select>
          {error && !detail && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
          <div className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-gray-100">
            {rows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-500">暂无会话</p>
            ) : (
              rows.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => setSelected(row.id)}
                  className={`block w-full border-b border-gray-100 px-4 py-3 text-left last:border-b-0 hover:bg-gray-50 ${
                    selected === row.id ? "bg-blue-50" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-gray-900">{row.sn.slice(0, 12)}…</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs ${
                        row.status === "OPEN"
                          ? "bg-amber-50 text-amber-700"
                          : row.status === "REPLIED"
                            ? "bg-green-50 text-green-700"
                            : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {STATUS_TEXT[row.status] ?? row.status}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-sm text-gray-600">{row.lastMessage || "（空）"}</div>
                  <div className="mt-1 text-xs text-gray-400">
                    {row.lastMessageAt} · {row.lastAuthor === "USER" ? "客户" : "客服"}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-2">
          {!detail ? (
            <div className="rounded-2xl bg-white p-8 text-center text-sm text-gray-500 shadow-sm ring-1 ring-gray-100">
              选择左侧会话查看内容
            </div>
          ) : (
            <div className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-gray-100">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-mono text-sm text-gray-900">{detail.ticket.sn}</div>
                  <div className="mt-1 text-xs text-gray-500">
                    语言 {detail.ticket.locale ?? "-"} · App {detail.ticket.appVersion ?? "-"} · 固件{" "}
                    {detail.quota?.firmware ?? "-"} · 开线于 {detail.ticket.createdAt}
                  </div>
                </div>
                <div className="flex gap-2">
                  {detail.ticket.status !== "CLOSED" ? (
                    <button type="button" className={btnClass} onClick={() => void changeStatus("CLOSED")}>
                      关闭会话
                    </button>
                  ) : (
                    <button type="button" className={btnClass} onClick={() => void changeStatus("OPEN")}>
                      重新打开
                    </button>
                  )}
                </div>
              </div>

              {detail.quota ? (
                <div className="grid gap-3 rounded-xl bg-gray-50 p-3 text-sm sm:grid-cols-4">
                  <div>
                    <div className="text-xs text-gray-500">免费剩余</div>
                    <div className="font-semibold text-gray-900">
                      {detail.quota.freeRemaining}/{detail.quota.freeTotal}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">充值剩余</div>
                    <div className="font-semibold text-gray-900">
                      {detail.quota.paidRemaining}/{detail.quota.paidTotal}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">出厂登记</div>
                    <div className="font-semibold text-gray-900">{detail.quota.provisioned ? "已登记" : "未登记"}</div>
                  </div>
                  <div>
                    <div className="text-xs text-gray-500">状态</div>
                    <div className={`font-semibold ${detail.quota.blocked ? "text-red-600" : "text-gray-900"}`}>
                      {detail.quota.blocked ? "已封禁" : "正常"}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-amber-700">这台设备还没有台账记录（可能是旧版 App 未带序列号）</p>
              )}

              <div className="max-h-[420px] space-y-3 overflow-y-auto">
                {detail.ticket.messages.map((message) => (
                  <div key={message.id} className={`flex ${message.author === "SUPPORT" ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${
                        message.author === "SUPPORT" ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-900"
                      }`}
                    >
                      <div className="whitespace-pre-wrap break-words">{message.content}</div>
                      <div className={`mt-1 text-xs ${message.author === "SUPPORT" ? "text-blue-100" : "text-gray-500"}`}>
                        {message.author === "SUPPORT" ? "客服" : "客户"} · {message.createdAt}
                        {message.grantId ? " · 含加次数" : ""}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3 border-t border-gray-100 pt-4">
                <textarea
                  className={inputClass}
                  rows={3}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="回复内容，客户在 App 里能看到"
                />
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={grant.on} onChange={(e) => setGrant((p) => ({ ...p, on: e.target.checked }))} />
                  同时调整这台设备的额度
                </label>
                {grant.on ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <select className={inputClass} value={grant.kind} onChange={(e) => setGrant((p) => ({ ...p, kind: e.target.value }))}>
                      <option value="PAID">充值次数</option>
                      <option value="FREE">免费次数</option>
                    </select>
                    <input
                      className={inputClass}
                      type="number"
                      value={grant.amount}
                      onChange={(e) => setGrant((p) => ({ ...p, amount: e.target.value }))}
                      placeholder="增减次数"
                    />
                    <input
                      className={inputClass}
                      value={grant.reason}
                      onChange={(e) => setGrant((p) => ({ ...p, reason: e.target.value }))}
                      placeholder="原因，例：微信转账 20 元"
                    />
                  </div>
                ) : null}
                {error && <div className="text-sm text-red-600">{error}</div>}
                {notice && <div className="text-sm text-green-600">{notice}</div>}
                <div className="flex justify-end">
                  <button type="button" className={primaryClass} disabled={!content.trim()} onClick={() => void reply()}>
                    发送回复
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
