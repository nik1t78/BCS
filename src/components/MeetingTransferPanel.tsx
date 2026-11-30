import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";
import type { User } from "../types";

type UserOption = { id: number; name: string };

export default function MeetingTransferPanel({
  meetingId,
  organizerId,
  status,
  user,
}: {
  meetingId: string;
  organizerId: string;
  status: string;
  user: User;
}) {
  const canTransfer =
    Number(organizerId) === Number(user.id) ||
    user.role === "admin" ||
    user.role === "moderator";
  const [users, setUsers] = useState<UserOption[]>([]);
  const [target, setTarget] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    if (!canTransfer || !["scheduled", "in-progress"].includes(status)) {
      return;
    }

    apiRequest("/users")
      .then((response: any) => {
        if (!active) return;

        const list = Array.isArray(response)
          ? response
          : Array.isArray(response?.data)
            ? response.data
            : [];
        setUsers(
          list.filter(
            (item: any) => Number(item.id) !== Number(organizerId),
          ),
        );
      })
      .catch((requestError: any) => {
        if (active) {
          setError(
            requestError?.message ||
              "Не удалось загрузить список пользователей",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [canTransfer, status, organizerId]);

  if (!canTransfer || !["scheduled", "in-progress"].includes(status)) {
    return null;
  }

  const submit = async () => {
    if (!target) {
      setError("Выберите нового организатора.");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");

    try {
      await apiRequest(`/meetings/${meetingId}/transfer`, {
        method: "POST",
        body: JSON.stringify({ organizer_id: Number(target) }),
      });
      setMessage(
        "Ответственный организатор изменён. Обновите карточку встречи.",
      );
      setTarget("");
    } catch (requestError: any) {
      setError(
        requestError?.message || "Не удалось передать встречу",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-3 space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
      <h4 className="text-sm font-semibold">Передача ответственности</h4>
      <div className="flex flex-wrap gap-2">
        <select
          value={target}
          onChange={(event) => setTarget(event.target.value)}
          className="min-w-0 flex-1 rounded border px-2 py-1 text-xs dark:bg-gray-700"
          aria-label="Новый организатор"
        >
          <option value="">Выберите нового организатора</option>
          {users.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={saving || !target}
          onClick={submit}
          className="rounded bg-indigo-600 px-3 py-1.5 text-xs text-white disabled:opacity-50"
        >
          {saving ? "Передача…" : "Передать"}
        </button>
      </div>
      {message && <p className="text-xs text-green-600">{message}</p>}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </section>
  );
}
