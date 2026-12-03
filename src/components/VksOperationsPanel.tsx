import React, { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../api/client";

type WaitEntry = any;
type Proposal = any;
type MeetingItem = any;

export default function VksOperationsPanel({ user }: { user: { id: number | string; role: string } }) {
  const canManageAttendance = user.role === "admin" || user.role === "moderator";
  const [waitlist, setWaitlist] = useState<WaitEntry[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [meetings, setMeetings] = useState<MeetingItem[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [selectedMeeting, setSelectedMeeting] = useState("");
  const [attendance, setAttendance] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({ title: "", room: "", date: "", start_time: "10:00", end_time: "11:00" });
  const [proposalForm, setProposalForm] = useState({ date: "", start_time: "10:00", end_time: "11:00", reason: "" });
  const [newOrganizerId, setNewOrganizerId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setMessage("");
    try {
      const [w, m, r, u] = await Promise.all([
        apiRequest("/waitlist"),
        apiRequest("/meetings?per_page=200"),
        apiRequest("/rooms"),
        apiRequest("/users"),
      ]);
      setWaitlist(Array.isArray(w?.data) ? w.data : []);
      if (user.role === "admin") {
        const p = await apiRequest("/admin/vks/time-proposals");
        setProposals(Array.isArray(p?.data) ? p.data : []);
      }
      setMeetings(Array.isArray(m?.data) ? m.data : []);
      setRooms(Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : []);
      setUsers(Array.isArray(u?.data) ? u.data : Array.isArray(u) ? u : []);
      if (!form.room && (r?.data?.length || r?.length)) setForm((v) => ({ ...v, room: (r?.data ?? r)[0]?.name ?? "" }));
    } catch (e: any) {
      setMessage(e?.message || "Не удалось загрузить операции ВКС");
    } finally {
      setLoading(false);
    }
  }, [form.room, user.role]);

  useEffect(() => { void load(); }, [load]);

  const selected = useMemo(() => meetings.find((m) => String(m.id) === selectedMeeting), [meetings, selectedMeeting]);
  const participantIds: number[] = useMemo<number[]>(() => {
    const ids: number[] = ((selected?.participants ?? []) as unknown[]).map((v: unknown) => Number(v)).filter((v: number) => Number.isFinite(v));
    return Array.from(new Set<number>(ids));
  }, [selected]);
  const participantUsers = participantIds.map((id) => users.find((u) => Number(u.id) === id)).filter(Boolean);

  useEffect(() => {
    if (!selectedMeeting) return;
    if (user.role === "admin") {
      apiRequest("/admin/vks/time-proposals")
        .then((res) => setProposals(Array.isArray(res?.data) ? res.data : []))
        .catch(() => setProposals([]));
    } else {
      apiRequest(`/meetings/${selectedMeeting}/time-proposals`)
        .then((res) => setProposals(Array.isArray(res?.data) ? res.data : []))
        .catch(() => setProposals([]));
    }
    if (canManageAttendance) {
      apiRequest(`/meetings/${selectedMeeting}/attendance`)
        .then((res) => {
          const next: Record<string, string> = {};
          (res?.data ?? []).forEach((row: any) => { next[String(row.user_id)] = row.status; });
          setAttendance(next);
        })
        .catch(() => setAttendance({}));
    }
  }, [selectedMeeting, user.role, canManageAttendance]);

  const decideProposal = async (id: number, decision: "accept" | "reject") => {
    try {
      await apiRequest(`/time-proposals/${id}/decision`, { method: "POST", body: JSON.stringify({ decision }) });
      setMessage(decision === "accept" ? "Предложенное время принято; участники уведомлены." : "Предложение отклонено.");
      await load();
    } catch (e: any) { setMessage(e?.message || "Не удалось обработать предложение"); }
  };

  const respondWaitlist = async (id: number, response: "accept" | "decline") => {
    try {
      await apiRequest(`/waitlist/${id}/respond`, { method: "POST", body: JSON.stringify({ response }) });
      setMessage(response === "accept" ? "Предложение принято. Теперь можно создать ВКС на освободившийся слот." : "Предложение отклонено.");
      await load();
    } catch (e: any) { setMessage(e?.message || "Не удалось обработать заявку"); }
  };

  const transferOrganization = async () => {
    if (!selectedMeeting || !newOrganizerId) return;
    try {
      await apiRequest(`/meetings/${selectedMeeting}/transfer-organization`, {
        method: "POST", body: JSON.stringify({ new_organizer_id: Number(newOrganizerId) }),
      });
      setMessage("Организатор ВКС изменён. Участники уведомлены.");
      setNewOrganizerId("");
      await load();
    } catch (e: any) { setMessage(e?.message || "Не удалось передать организацию ВКС"); }
  };

  const createProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMeeting) return;
    try {
      await apiRequest(`/meetings/${selectedMeeting}/time-proposals`, { method: "POST", body: JSON.stringify(proposalForm) });
      setMessage("Предложение альтернативного времени отправлено организатору.");
      setProposalForm((v) => ({ ...v, reason: "" }));
      if (user.role !== "admin") {
        const res = await apiRequest(`/meetings/${selectedMeeting}/time-proposals`);
        setProposals(Array.isArray(res?.data) ? res.data : []);
      }
    } catch (e: any) { setMessage(e?.message || "Не удалось отправить предложение"); }
  };

  const createWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest("/waitlist", { method: "POST", body: JSON.stringify(form) });
      setMessage("Заявка добавлена в лист ожидания.");
      setForm((v) => ({ ...v, title: "" }));
      await load();
    } catch (e: any) { setMessage(e?.message || "Не удалось добавить заявку"); }
  };

  const saveAttendance = async () => {
    if (!selectedMeeting) return;
    setSaving(true);
    try {
      await apiRequest(`/meetings/${selectedMeeting}/attendance`, {
        method: "PUT",
        body: JSON.stringify({ attendance: participantIds.map((id) => ({ user_id: id, status: attendance[String(id)] || "no_show" })) }),
      });
      setMessage("Явка сохранена. Данные попадут в аналитику.");
    } catch (e: any) { setMessage(e?.message || "Не удалось сохранить явку"); }
    finally { setSaving(false); }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div><h3 className="text-lg font-semibold text-gray-800 dark:text-gray-100">Операции ВКС</h3><p className="text-sm text-gray-500">Лист ожидания, переносы и контроль явки</p></div>
        <button onClick={() => void load()} disabled={loading} className="px-3 py-2 rounded-lg bg-gray-100 dark:bg-gray-700 text-sm"><i className={`fas fa-sync-alt mr-2 ${loading ? "fa-spin" : ""}`}></i>Обновить</button>
      </div>
      {message && <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 p-3 text-sm text-blue-800 dark:text-blue-200">{message}</div>}

      <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h4 className="font-semibold">Лист ожидания</h4>
        <form onSubmit={createWaitlist} className="grid grid-cols-1 md:grid-cols-6 gap-2">
          <input required placeholder="Тема ВКС" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="md:col-span-2 rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <select required value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600">{rooms.map((r) => <option key={r.id} value={r.name}>{r.name}</option>)}</select>
          <input required type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <input required type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <input required type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
          <button className="md:col-span-6 justify-self-start rounded-lg bg-blue-600 px-4 py-2 text-white text-sm">Добавить в лист ожидания</button>
        </form>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-gray-500"><th className="p-2">Заявка</th><th className="p-2">Зал / слот</th><th className="p-2">Автор</th><th className="p-2">Статус</th><th className="p-2">Действия</th></tr></thead>
          <tbody>{waitlist.map((w) => <tr key={w.id} className="border-t dark:border-gray-700"><td className="p-2">{w.title}</td><td className="p-2">{w.room}<br/>{String(w.date).slice(0,10)} {String(w.start_time).slice(0,5)}–{String(w.end_time).slice(0,5)}</td><td className="p-2">{w.requester?.name ?? "—"}</td><td className="p-2">{({waiting:"Ожидает",offered:"Предложено",accepted:"Принято",declined:"Отклонено",expired:"Истекло",cancelled:"Закрыто"} as any)[w.status] ?? w.status}</td><td className="p-2 whitespace-nowrap">{w.status === "offered" && <><button onClick={() => void respondWaitlist(w.id,"accept")} className="text-green-600 mr-2">Принять</button><button onClick={() => void respondWaitlist(w.id,"decline")} className="text-red-600">Отклонить</button></>}</td></tr>)}</tbody>
        </table>{waitlist.length === 0 && <p className="py-4 text-center text-gray-400">Заявок пока нет</p>}</div>
      </section>

      <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h4 className="font-semibold">Предложения альтернативного времени</h4>
        {selectedMeeting && (user.role === "admin" || Number(selected?.organizer_id) === Number(user.id)) && <div className="flex flex-wrap gap-2">
          <select value={newOrganizerId} onChange={(e) => setNewOrganizerId(e.target.value)} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="">Передать организацию пользователю…</option>{users.filter((u) => Number(u.id) !== Number(selected?.organizer_id) && u.is_active !== false).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <button type="button" disabled={!newOrganizerId} onClick={() => void transferOrganization()} className="rounded-lg bg-indigo-600 px-4 py-2 text-white text-sm disabled:opacity-50">Передать организацию ВКС</button>
        </div>}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <select value={selectedMeeting} onChange={(e) => setSelectedMeeting(e.target.value)} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="">Выберите свою ВКС</option>{meetings.map((m) => <option key={m.id} value={m.id}>{String(m.date).slice(0,10)} {String(m.start_time).slice(0,5)} — {m.title}</option>)}</select>
          {selectedMeeting && <form onSubmit={createProposal} className="grid grid-cols-2 gap-2">
            <input required type="date" value={proposalForm.date} onChange={(e) => setProposalForm({ ...proposalForm, date: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
            <input required type="time" value={proposalForm.start_time} onChange={(e) => setProposalForm({ ...proposalForm, start_time: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
            <input required type="time" value={proposalForm.end_time} onChange={(e) => setProposalForm({ ...proposalForm, end_time: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
            <input placeholder="Причина переноса" value={proposalForm.reason} onChange={(e) => setProposalForm({ ...proposalForm, reason: e.target.value })} className="rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600" />
            <button className="col-span-2 rounded-lg bg-blue-600 px-4 py-2 text-white text-sm">Предложить новое время</button>
          </form>}
        </div>
        {proposals.length === 0 ? <p className="text-sm text-gray-500">Предложений пока нет</p> : proposals.map((p) => <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 border-t dark:border-gray-700 pt-3"><div className="text-sm"><b>{p.meeting?.title ?? "ВКС"}</b><div className="text-gray-500">{p.proposer?.name ?? "Участник"} предлагает {String(p.proposed_date).slice(0,10)} {String(p.proposed_start_time).slice(0,5)}–{String(p.proposed_end_time).slice(0,5)}</div>{p.reason && <div className="text-gray-500">{p.reason}</div>}</div>{(user.role === "admin" || Number(selected?.organizer_id) === Number(user.id)) && <div className="flex gap-2"><button onClick={() => void decideProposal(p.id,"accept")} className="rounded bg-green-600 px-3 py-1.5 text-white text-sm">Принять</button><button onClick={() => void decideProposal(p.id,"reject")} className="rounded bg-red-600 px-3 py-1.5 text-white text-sm">Отклонить</button></div>}</div>)}
      </section>

      {canManageAttendance && <section className="rounded-xl bg-white dark:bg-gray-800 p-4 shadow-sm space-y-3">
        <h4 className="font-semibold">Контроль явки и неявок</h4>
        <select value={selectedMeeting} onChange={(e) => setSelectedMeeting(e.target.value)} className="w-full md:max-w-xl rounded-lg border p-2 dark:bg-gray-700 dark:border-gray-600"><option value="">Выберите ВКС</option>{meetings.map((m) => <option key={m.id} value={m.id}>{String(m.date).slice(0,10)} {String(m.start_time).slice(0,5)} — {m.title}</option>)}</select>
        {selectedMeeting && <><div className="space-y-2">{participantUsers.map((u: any) => <div key={u.id} className="flex flex-wrap items-center justify-between gap-2 border-t dark:border-gray-700 pt-2"><span className="text-sm">{u.name}</span><select value={attendance[String(u.id)] || "present"} onChange={(e) => setAttendance((v) => ({ ...v, [String(u.id)]: e.target.value }))} className="rounded-lg border p-2 text-sm dark:bg-gray-700 dark:border-gray-600"><option value="present">Присутствовал</option><option value="late">Опоздал</option><option value="no_show">Не явился</option><option value="excused">Отсутствовал по уважительной причине</option></select></div>)}</div><button onClick={() => void saveAttendance()} disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-white text-sm disabled:opacity-50">{saving ? "Сохранение…" : "Сохранить явку"}</button></>}
      </section>}
    </div>
  );
}
