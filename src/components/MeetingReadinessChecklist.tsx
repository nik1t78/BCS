import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";

interface ReadinessCheck {
  key: string;
  label: string;
  status: "passed" | "warning" | "blocked";
  required: boolean;
  message: string;
}

interface ReadinessResult {
  ready: boolean;
  score: number;
  checks: ReadinessCheck[];
}

interface Props {
  meetingId: string;
  canView: boolean;
}

// prettier-ignore
export default function MeetingReadinessChecklist({ meetingId, canView }: Props) {
  const [result, setResult] = useState<ReadinessResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    if (!canView) return;

    apiRequest("/meetings/" + meetingId + "/readiness")
      .then((response) => {
        if (active) setResult((response?.data || null) as ReadinessResult | null);
      })
      .catch((requestError: Error) => {
        if (active) setError(requestError.message || "Не удалось проверить готовность ВКС");
      });

    return () => {
      active = false;
    };
  }, [meetingId, canView]);

  if (!canView) return null;

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          <i className="fas fa-clipboard-check text-indigo-500 mr-1.5" aria-hidden="true" />
          Готовность ВКС
        </h4>
        {result && (
          <span className={"text-xs font-semibold " + (result.ready ? "text-green-600" : "text-red-600")}>
            {result.ready ? "Готова" : "Не готова"} · {result.score}%
          </span>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-amber-600">{error}</p>}
      {!result && !error && <p className="text-xs text-gray-400">Проверка готовности…</p>}

      {result && (
        <ul className="space-y-1.5">
          {result.checks.map((check) => (
            <li key={check.key} className="flex items-start gap-2 text-xs">
              <i
                className={[
                  "fas",
                  check.status === "passed"
                    ? "fa-check-circle text-green-600"
                    : check.status === "blocked"
                      ? "fa-times-circle text-red-600"
                      : "fa-exclamation-triangle text-amber-600",
                  "mt-0.5",
                ].join(" ")}
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="font-medium text-gray-700 dark:text-gray-200">{check.label}</span>
                {check.status !== "passed" && (
                  <span className="block text-gray-500 dark:text-gray-400">{check.message}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
