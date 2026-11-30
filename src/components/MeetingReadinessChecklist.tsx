import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";

interface Check {
  key: string;
  label: string;
  status: "passed" | "warning" | "blocked";
  required: boolean;
  message: string;
}

interface Result {
  ready: boolean;
  score: number;
  total: number;
  checks: Check[];
}

export default function MeetingReadinessChecklist({
  meetingId,
}: {
  meetingId: string;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    apiRequest(`/meetings/${meetingId}/readiness`)
      .then((response: any) => {
        if (active) setResult(response?.data ?? null);
      })
      .catch((requestError: any) => {
        if (active) {
          setError(
            requestError?.message || "Не удалось проверить готовность ВКС",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [meetingId]);

  return (
    <section className="mt-3 space-y-2 border-t border-gray-200 pt-3 dark:border-gray-700">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">Готовность ВКС</h4>
        {result && (
          <span
            className={`text-xs font-semibold ${
              result.ready ? "text-green-600" : "text-amber-600"
            }`}
          >
            {result.score}% · {result.ready ? "Готово" : "Есть замечания"}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {!result && !error && (
        <p className="text-xs text-gray-400">Проверка…</p>
      )}
      {result?.checks.map((check) => (
        <div key={check.key} className="flex items-start gap-2 text-xs">
          <span
            className={
              check.status === "passed"
                ? "text-green-600"
                : check.status === "blocked"
                  ? "text-red-600"
                  : "text-amber-600"
            }
          >
            {check.status === "passed"
              ? "✓"
              : check.status === "blocked"
                ? "!"
                : "•"}
          </span>
          <div>
            <p className="font-medium">{check.label}</p>
            {check.status !== "passed" && (
              <p className="text-gray-500">{check.message}</p>
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
