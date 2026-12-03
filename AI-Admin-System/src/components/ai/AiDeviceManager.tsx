"use client";

import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";

interface DeviceRow {
  sn: string;
  provisioned: boolean;
  batchNo: string | null;
  activatedAt: string | null;
  lastSeenAt: string | null;
  lastIp: string | null;
  boardModel: string | null;
  screenModel: string | null;
  firmware: string | null;
  appVersion: string | null;
  freeTotal: number;
  freeTotalOverridden: boolean;
  freeUsed: number;
  paidTotal: number;
  paidUsed: number;
  freeRemaining: number;
  paidRemaining: number;
  remaining: number;
  blocked: boolean;
  note: string | null;
  grantCount: number;
}

interface GrantRow {
  id: number;
  kind: string;
  amount: number;
  balanceAfter: number | null;
  reason: string;
  operator: string | null;
  createdAt: string;
}

const inputClass =
  "mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500";
const btnClass = "rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50";
const primaryClass = "rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50";

export function AiDeviceManager({ canGrant, canUpdate, canImport }: { canGrant: boolean; canUpdate: boolean; canImport: boolean }) {
  const [rows, setRows] = useState<DeviceRow[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ all: 0, activated: 0, blocked: 0, paidTotal: 0, freeTotal: 0 });
  const [defaultFree, setDefaultFree] = useState(10);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState({ q: "", state: "" });
  const [grantTarget, setGrantTarget] = useState<DeviceRow | null>(null);
  const [editTarget, setEditTarget] = useState<DeviceRow | null>(null);
  const [history, setHistory] = useState<{ sn: string; grants: GrantRow[] } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [batchNo, setBatchNo] = useState("");
  const [form, setForm] = useState({ kind: "PAID", amount: "10", reason: "" });
  const [edit, setEdit] = useState({ blocked: false, note: "", freeTotal: "" });
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (filters.q) params.set("q", filters.q);
      if (filters.state) params.set("state", filters.state);
      const res = await fetch(`/api/admin/ai/devices?${params}`);
      if (res.ok) {
        const data = await res.json();
        setRows(data.list);
        setTotal(data.total);
        setStats(data.stats);
        setDefaultFree(data.defaultFree);
        setError("");
      } else {
        // An expired session must not look like an empty ledger.
        setError(res.status === 401 ? "登录已过期，请重新登录后台" : `加载失败（${res.status}）`);
      }
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  async function post(path: string, init: RequestInit) {
    setError("");
    setMessage("");
    const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...init });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "操作失败");
      return null;
    }
    return data;
  }

  async function submitGrant() {
    if (!grantTarget) return;
    const data = await post(`/api/admin/ai/devices/${grantTarget.sn}/grant`, {
      method: "POST",
      body: JSON.stringify({ kind: form.kind, amount: Number(form.amount), reason: form.reason }),
    });
    if (!data) return;
    setGrantTarget(null);
    setForm({ kind: "PAID", amount: "10", reason: "" });
    setMessage("额度已调整，并已记入流水");
    void load();
  }

  async function submitEdit() {
    if (!editTarget) return;
    const freeTotal = edit.freeTotal.trim();
    const data = await post(`/api/admin/ai/devices/${editTarget.sn}`, {
      method: "PATCH",
      body: JSON.stringify({
        blocked: edit.blocked,
        note: edit.note.trim() || null,
        freeTotal: freeTotal === "" ? null : Number(freeTotal),
      }),
    });
    if (!data) return;
    setEditTarget(null);
    setMessage("设备已更新");
    void load();
  }

  async function submitImport() {
    const sns = importText
      .split(/[\s,;]+/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (!sns.length) {
      setError("请至少粘贴一个序列号");
      return;
    }
    const data = await post("/api/admin/ai/devices/import", {
      method: "POST",
      body: JSON.stringify({ sns, batchNo: batchNo.trim() || undefined }),
    });
    if (!data) return;
    setImportOpen(false);
    setImportText("");
    setMessage(`导入完成：新增 ${data.created}，更新 ${data.updated}`);
    void load();
  }

  async function openHistory(sn: string) {
    const res = await fetch(`/api/admin/ai/devices/${sn}`);
    if (!res.ok) return;
    const data = await res.json();
    setHistory({ sn, grants: data.grants });
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">AI 设备台账</h1>
        <p className="mt-1 text-sm text-gray-500">
          按相框序列号记额度。当前全局默认免费 {defaultFree} 次，改这里只需环境变量 AI_FREE_QUOTA，未单独设过值的设备会自动跟随。
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "台账内设备", value: stats.all },
          { label: "已配对激活", value: stats.activated },
          { label: "累计充值次数", value: stats.paidTotal },
          { label: "已封禁", value: stats.blocked },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
            <div className="text-sm text-gray-500">{card.label}</div>
            <div className="mt-1 text-2xl font-bold text-gray-900">{card.value}</div>
          </div>
        ))}
      </div>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-gray-100">
        <div className="grid gap-4 md:grid-cols-3">
          <label className="block text-sm text-gray-700">
            序列号
            <input
              type="text"
              value={filters.q}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, q: e.target.value }));
                setPage(1);
              }}
              placeholder="粘贴或输入片段"
              className={inputClass}
            />
          </label>
          <label className="block text-sm text-gray-700">
            筛选
            <select
              value={filters.state}
              onChange={(e) => {
                setFilters((prev) => ({ ...prev, state: e.target.value }));
                setPage(1);
              }}
              className={inputClass}
            >
              <option value="">全部设备</option>
              <option value="ACTIVATED">已配对激活</option>
              <option value="UNACTIVATED">未激活（仅调用过接口）</option>
              <option value="UNPROVISIONED">未登记（不在出厂清单）</option>
              <option value="PAID">有充值记录</option>
              <option value="BLOCKED">已封禁</option>
            </select>
          </label>
          <div className="flex items-end gap-2">
            <button type="button" className={btnClass} onClick={() => setFilters({ q: "", state: "" })}>
              重置
            </button>
            {canImport ? (
              <button type="button" className={primaryClass} onClick={() => setImportOpen(true)}>
                导入出厂序列号
              </button>
            ) : null}
          </div>
        </div>
        {(message || error) && (
          <div className={`mt-3 text-sm ${error ? "text-red-600" : "text-green-600"}`}>{error || message}</div>
        )}
        <div className="mt-3 text-sm text-gray-500">共 {total} 条记录</div>
      </div>

      <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-gray-100">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr>
              {["序列号", "登记", "激活时间", "最后活跃", "免费", "充值", "剩余", "状态", "操作"].map((head) => (
                <th key={head} className="px-4 py-3 text-left font-medium text-gray-500 whitespace-nowrap">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 bg-white">
            {loading ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-gray-500">
                  加载中...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-gray-500">
                  暂无数据
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.sn} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <div className="font-mono text-xs text-gray-900">{row.sn}</div>
                    {row.note ? (
                      <div className="mt-0.5 max-w-[180px] truncate text-xs text-gray-500" title={row.note}>
                        {row.note}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    {row.provisioned ? (
                      <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700">{row.batchNo || "已登记"}</span>
                    ) : (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">未登记</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-gray-600">{row.activatedAt ?? "未激活"}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-gray-600">{row.lastSeenAt ?? "-"}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                    {row.freeRemaining}/{row.freeTotal}
                    {row.freeTotalOverridden ? "" : "（默认）"}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap text-gray-600">
                    {row.paidRemaining}/{row.paidTotal}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className={row.remaining > 0 ? "font-semibold text-gray-900" : "font-semibold text-red-600"}>
                      {row.remaining}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {row.blocked ? (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-700">已封禁</span>
                    ) : (
                      <span className="text-xs text-gray-400">正常</span>
                    )}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex gap-2">
                      {canGrant ? (
                        <button type="button" className={btnClass} onClick={() => setGrantTarget(row)}>
                          调额度
                        </button>
                      ) : null}
                      {canUpdate ? (
                        <button
                          type="button"
                          className={btnClass}
                          onClick={() => {
                            setEditTarget(row);
                            setEdit({ blocked: row.blocked, note: row.note ?? "", freeTotal: row.freeTotalOverridden ? String(row.freeTotal) : "" });
                          }}
                        >
                          设置
                        </button>
                      ) : null}
                      <button type="button" className={btnClass} onClick={() => void openHistory(row.sn)}>
                        流水 {row.grantCount ? `(${row.grantCount})` : ""}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-gray-600">
        <span>
          第 {page} / {totalPages} 页
        </span>
        <div className="flex gap-2">
          <button type="button" className={btnClass} disabled={page <= 1} onClick={() => setPage((v) => v - 1)}>
            上一页
          </button>
          <button type="button" className={btnClass} disabled={page >= totalPages} onClick={() => setPage((v) => v + 1)}>
            下一页
          </button>
        </div>
      </div>

      <Modal open={!!grantTarget} onClose={() => setGrantTarget(null)} title={`调整额度 · ${grantTarget?.sn ?? ""}`} maxWidth="max-w-lg">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            当前免费剩 {grantTarget?.freeRemaining ?? 0} 次、充值剩 {grantTarget?.paidRemaining ?? 0} 次。扣费时先扣免费、再扣充值。
          </p>
          <label className="block text-sm text-gray-700">
            额度类型
            <select className={inputClass} value={form.kind} onChange={(e) => setForm((p) => ({ ...p, kind: e.target.value }))}>
              <option value="PAID">充值次数（客户付费）</option>
              <option value="FREE">免费次数（活动赠送）</option>
            </select>
          </label>
          <label className="block text-sm text-gray-700">
            增减次数
            <input
              className={inputClass}
              type="number"
              value={form.amount}
              onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
              placeholder="正数增加，负数收回"
            />
          </label>
          <label className="block text-sm text-gray-700">
            原因（必填，用于对账）
            <textarea
              className={inputClass}
              rows={3}
              value={form.reason}
              onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
              placeholder="例：2026-12-03 微信转账 20 元，充值 10 次"
            />
          </label>
          {error && <div className="text-sm text-red-600">{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" className={btnClass} onClick={() => setGrantTarget(null)}>
              取消
            </button>
            <button type="button" className={primaryClass} onClick={() => void submitGrant()}>
              确认调整
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!editTarget} onClose={() => setEditTarget(null)} title={`设备设置 · ${editTarget?.sn ?? ""}`} maxWidth="max-w-lg">
        <div className="space-y-4">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={edit.blocked} onChange={(e) => setEdit((p) => ({ ...p, blocked: e.target.checked }))} />
            封禁该设备（禁止出图）
          </label>
          <label className="block text-sm text-gray-700">
            单独免费额度
            <input
              className={inputClass}
              type="number"
              value={edit.freeTotal}
              onChange={(e) => setEdit((p) => ({ ...p, freeTotal: e.target.value }))}
              placeholder={`留空表示跟随全局默认 ${defaultFree}`}
            />
          </label>
          <label className="block text-sm text-gray-700">
            备注
            <textarea
              className={inputClass}
              rows={2}
              value={edit.note}
              onChange={(e) => setEdit((p) => ({ ...p, note: e.target.value }))}
              placeholder="例：经销商样品机 / 售后换新机"
            />
          </label>
          <p className="text-xs text-gray-500">
            主板 {editTarget?.boardModel ?? "-"} · 屏幕 {editTarget?.screenModel ?? "-"} · 固件 {editTarget?.firmware ?? "-"} · App{" "}
            {editTarget?.appVersion ?? "-"} · 最近 IP {editTarget?.lastIp ?? "-"}
          </p>
          {error && <div className="text-sm text-red-600">{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" className={btnClass} onClick={() => setEditTarget(null)}>
              取消
            </button>
            <button type="button" className={primaryClass} onClick={() => void submitEdit()}>
              保存
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="导入出厂序列号" maxWidth="max-w-lg">
        <div className="space-y-4">
          <label className="block text-sm text-gray-700">
            批次号（可选）
            <input className={inputClass} value={batchNo} onChange={(e) => setBatchNo(e.target.value)} placeholder="例：2026-11 首批 500 台" />
          </label>
          <label className="block text-sm text-gray-700">
            序列号列表（空格、逗号或换行分隔，单次最多 5000）
            <textarea className={inputClass} rows={8} value={importText} onChange={(e) => setImportText(e.target.value)} />
          </label>
          {error && <div className="text-sm text-red-600">{error}</div>}
          <div className="flex justify-end gap-2">
            <button type="button" className={btnClass} onClick={() => setImportOpen(false)}>
              取消
            </button>
            <button type="button" className={primaryClass} onClick={() => void submitImport()}>
              导入
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!history} onClose={() => setHistory(null)} title={`额度流水 · ${history?.sn ?? ""}`} maxWidth="max-w-2xl">
        {history && history.grants.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-500">这台设备还没有额度调整记录</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-gray-500">
                <th className="py-2">时间</th>
                <th className="py-2">类型</th>
                <th className="py-2">增减</th>
                <th className="py-2">变更后剩余</th>
                <th className="py-2">操作人</th>
                <th className="py-2">原因</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {history?.grants.map((grant) => (
                <tr key={grant.id}>
                  <td className="py-2 whitespace-nowrap text-gray-600">{grant.createdAt}</td>
                  <td className="py-2">{grant.kind === "FREE" ? "免费" : "充值"}</td>
                  <td className="py-2">{grant.amount > 0 ? `+${grant.amount}` : grant.amount}</td>
                  <td className="py-2">{grant.balanceAfter ?? "-"}</td>
                  <td className="py-2">{grant.operator ?? "系统"}</td>
                  <td className="py-2 text-gray-600">{grant.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Modal>
    </div>
  );
}
