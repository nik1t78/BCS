import React, { useState } from "react";
import { login, register } from "../store-api";

interface AuthPageProps {
  onLogin: () => void;
}

export default function AuthPage({ onLogin }: AuthPageProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [department, setDepartment] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  // ÐÐ½Ð¾Ð¿ÐºÐ°-Â«Ð³Ð»Ð°Ð·Ð¸ÐºÂ» Ð¿Ð¾ÐºÐ°Ð·Ð°/ÑÐºÑÑÑÐ¸Ñ Ð¿Ð°ÑÐ¾Ð»Ñ
  const EyeToggle = ({ shown, onToggle }: { shown: boolean; onToggle: () => void }) => (
    <button
      type="button"
      onClick={onToggle}
      tabIndex={-1}
      aria-label={shown ? "Ð¡ÐºÑÑÑÑ Ð¿Ð°ÑÐ¾Ð»Ñ" : "ÐÐ¾ÐºÐ°Ð·Ð°ÑÑ Ð¿Ð°ÑÐ¾Ð»Ñ"}
      className="absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors duration-200 hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <i className={`fas ${shown ? "fa-eye-slash" : "fa-eye"}`}></i>
    </button>
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const result = await login(loginValue, password);
      if (result.success) {
        onLogin();
      } else {
        setError(result.error || "ÐÑÐ¸Ð±ÐºÐ° Ð²ÑÐ¾Ð´Ð°");
      }
    } catch (error: any) {
      setError(error.message || "ÐÑÐ¸Ð±ÐºÐ° Ð²ÑÐ¾Ð´Ð°");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!name || !loginValue || !password) {
      setError("ÐÐ°Ð¿Ð¾Ð»Ð½Ð¸ÑÐµ Ð²ÑÐµ Ð¾Ð±ÑÐ·Ð°ÑÐµÐ»ÑÐ½ÑÐµ Ð¿Ð¾Ð»Ñ");
      return;
    }
    if (password.length < 8) {
      setError("ÐÐ°ÑÐ¾Ð»Ñ Ð´Ð¾Ð»Ð¶ÐµÐ½ Ð±ÑÑÑ Ð½Ðµ Ð¼ÐµÐ½ÐµÐµ 8 ÑÐ¸Ð¼Ð²Ð¾Ð»Ð¾Ð²");
      return;
    }
    // ÐÑÐ¾Ð²ÐµÑÐºÐ° Ð¤ÐÐ: ÑÐ¾Ð»ÑÐºÐ¾ Ð±ÑÐºÐ²Ñ, Ð¿ÑÐ¾Ð±ÐµÐ»Ñ Ð¸ Ð´ÐµÑÐ¸ÑÑ (ÐºÐ¸ÑÐ¸Ð»Ð»Ð¸ÑÐ°/Ð»Ð°ÑÐ¸Ð½Ð¸ÑÐ°), Ð¼Ð¸Ð½Ð¸Ð¼ÑÐ¼ Ð´Ð²Ð° ÑÐ»Ð¾Ð²Ð°
    const fio = name.trim().replace(/\s+/g, " ");
    if (!/^[Ð-Ð¯Ð°-ÑÐÑA-Za-z]+(?:[ -][Ð-Ð¯Ð°-ÑÐÑA-Za-z]+)+$/.test(fio)) {
      setError("Ð£ÐºÐ°Ð¶Ð¸ÑÐµ Ð¤ÐÐ Ð¿Ð¾Ð»Ð½Ð¾ÑÑÑÑ: ÑÐ°Ð¼Ð¸Ð»Ð¸Ñ Ð¸ Ð¸Ð¼Ñ (ÑÐ¾Ð»ÑÐºÐ¾ Ð±ÑÐºÐ²Ñ, Ð±ÐµÐ· ÑÐ¸ÑÑ Ð¸ ÑÐ¸Ð¼Ð²Ð¾Ð»Ð¾Ð²)");
      return;
    }
    if (!/[A-Za-zÐ-Ð¯Ð°-ÑÐÑ]/.test(password) || !/[0-9]/.test(password)) {
      setError("ÐÐ°ÑÐ¾Ð»Ñ Ð´Ð¾Ð»Ð¶ÐµÐ½ ÑÐ¾Ð´ÐµÑÐ¶Ð°ÑÑ ÑÐ¾ÑÑ Ð±Ñ Ð¾Ð´Ð½Ñ Ð±ÑÐºÐ²Ñ Ð¸ Ð¾Ð´Ð½Ñ ÑÐ¸ÑÑÑ");
      return;
    }
    if (password2 !== password) {
      setError("ÐÐ°ÑÐ¾Ð»Ð¸ Ð½Ðµ ÑÐ¾Ð²Ð¿Ð°Ð´Ð°ÑÑ â Ð¿ÑÐ¾Ð²ÐµÑÑÑÐµ Ð¿Ð¾Ð»Ðµ Â«ÐÐ¾Ð´ÑÐ²ÐµÑÐ¶Ð´ÐµÐ½Ð¸Ðµ Ð¿Ð°ÑÐ¾Ð»ÑÂ»");
      return;
    }
    if (phone && !/^\+?[\d\s()-]{7,18}$/.test(phone.trim())) {
      setError("Ð¢ÐµÐ»ÐµÑÐ¾Ð½ ÑÐºÐ°Ð·Ð°Ð½ Ð½ÐµÐ²ÐµÑÐ½Ð¾ (Ð¿ÑÐ¸Ð¼ÐµÑ: +7 (999) 123-45-67)");
      return;
    }
    if (!department.trim()) {
      setError("Ð£ÐºÐ°Ð¶Ð¸ÑÐµ Ð¾ÑÐ´ÐµÐ» â Ð¾Ð½ Ð½ÑÐ¶ÐµÐ½ Ð´Ð»Ñ ÐºÐ¾ÑÑÐµÐºÑÐ½Ð¾Ð³Ð¾ Ð¾ÑÐ¾Ð±ÑÐ°Ð¶ÐµÐ½Ð¸Ñ Ð² ÑÐ¸ÑÑÐµÐ¼Ðµ");
      return;
    }

    setLoading(true);

    try {
      const result = await register(name, loginValue, password, phone, department);
      if (result.success) {
        onLogin();
      } else {
        setError(result.error || "ÐÑÐ¸Ð±ÐºÐ° ÑÐµÐ³Ð¸ÑÑÑÐ°ÑÐ¸Ð¸");
      }
    } catch (error: any) {
      setError(error.message || "ÐÑÐ¸Ð±ÐºÐ° ÑÐµÐ³Ð¸ÑÑÑÐ°ÑÐ¸Ð¸");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-blue-50 to-indigo-100 px-4 py-8">
      <div className="relative w-full max-w-md">
        <div className="mb-7 text-center">
          <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-700 shadow-lg shadow-blue-900/15">
            <i className="fas fa-video text-3xl text-white"></i>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            {mode === "login" ? "ÐÑÐ¾Ð´ Ð² ÑÐ¸ÑÑÐµÐ¼Ñ" : "Ð ÐµÐ³Ð¸ÑÑÑÐ°ÑÐ¸Ñ"}
          </h1>
          <p className="mt-2 text-sm text-slate-600">Ð¡Ð¸ÑÑÐµÐ¼Ð° ÑÐ¿ÑÐ°Ð²Ð»ÐµÐ½Ð¸Ñ Ð²Ð¸Ð´ÐµÐ¾ÐºÐ¾Ð½ÑÐµÑÐµÐ½ÑÐ¸ÑÐ¼Ð¸</p>
        </div>

        <div className="rounded-3xl border border-white/80 bg-white p-6 shadow-xl shadow-slate-900/10 sm:p-8">
          <div className="mb-6">
            <p className="text-center text-sm font-semibold text-slate-700">ÐÐ²ÑÐ¾ÑÐ¸Ð·Ð°ÑÐ¸Ñ ÑÐ¾ÑÑÑÐ´Ð½Ð¸ÐºÐ°</p>
          </div>
          <div className="mb-4 flex items-center justify-center text-sm">
            {mode === "login" ? (
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 transition-colors duration-200 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                ÐÐ°ÑÐµÐ³Ð¸ÑÑÑÐ¸ÑÐ¾Ð²Ð°ÑÑÑÑ
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError("");
                }}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-blue-700 transition-colors duration-200 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                Ð£Ð¶Ðµ ÐµÑÑÑ ÑÑÑÑÐ½Ð°Ñ Ð·Ð°Ð¿Ð¸ÑÑ? ÐÐ¾Ð¹ÑÐ¸
              </button>
            )}
          </div>
          {mode === "register" && (
            <p className="mb-4 text-center text-sm text-gray-500">
              Ð¡Ð¾Ð·Ð´Ð°Ð¹ÑÐµ ÑÑÑÑÐ½ÑÑ Ð·Ð°Ð¿Ð¸ÑÑ ÑÐ¾ÑÑÑÐ´Ð½Ð¸ÐºÐ°. ÐÐ¾Ð²Ð°Ñ ÑÑÑÑÐ½Ð°Ñ Ð·Ð°Ð¿Ð¸ÑÑ Ð¿Ð¾Ð»ÑÑÐ°ÐµÑ Ð¾Ð±ÑÑÐ½ÑÑ ÑÐ¾Ð»Ñ Ð¿Ð¾Ð»ÑÐ·Ð¾Ð²Ð°ÑÐµÐ»Ñ.
            </p>
          )}

          {error && (
            <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
              <i className="fas fa-exclamation-circle mr-2"></i>
              {error}
            </div>
          )}

          {mode === "login" ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÐ¾Ð³Ð¸Ð½</label>
                <input
                  type="text"
                  required
                  value={loginValue}
                  onChange={(e) => setLoginValue(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="ÐÐ²ÐµÐ´Ð¸ÑÐµ Ð»Ð¾Ð³Ð¸Ð½"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÐ°ÑÐ¾Ð»Ñ</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-12 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                    placeholder="â¢â¢â¢â¢â¢â¢â¢â¢"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-12 rounded-xl bg-blue-700 px-5 py-3.5 font-semibold text-white shadow-md shadow-blue-700/15 transition-colors duration-200 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30 active:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
              >
                {loading ? "ÐÑÐ¾Ð´..." : "ÐÐ¾Ð¹ÑÐ¸"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Ð¤ÐÐ *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="ÐÐ²Ð°Ð½Ð¾Ð² ÐÐ²Ð°Ð½ ÐÐ²Ð°Ð½Ð¾Ð²Ð¸Ñ"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÐ¾Ð³Ð¸Ð½ *</label>
                <input
                  type="text"
                  required
                  value={loginValue}
                  onChange={(e) => setLoginValue(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="ivanov"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÐ°ÑÐ¾Ð»Ñ *</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-12 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                    minLength={8}
                    placeholder="ÐÐ¸Ð½Ð¸Ð¼ÑÐ¼ 8 ÑÐ¸Ð¼Ð²Ð¾Ð»Ð¾Ð²: Ð±ÑÐºÐ²Ñ Ð¸ ÑÐ¸ÑÑÑ"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÐ¾Ð´ÑÐ²ÐµÑÐ¶Ð´ÐµÐ½Ð¸Ðµ Ð¿Ð°ÑÐ¾Ð»Ñ *</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    className={`w-full rounded-xl border bg-white px-4 py-3 pr-12 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 focus:ring-4 ${
                      password2 && password2 !== password
                        ? "border-red-300 focus:border-red-500 focus:ring-red-500/10"
                        : "border-slate-200 hover:border-blue-300 focus:border-blue-600 focus:ring-blue-600/10"
                    }`}
                    placeholder="ÐÐ¾Ð²ÑÐ¾ÑÐ¸ÑÐµ Ð¿Ð°ÑÐ¾Ð»Ñ"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
                {password2 && password2 !== password && (
                  <p className="mt-1 text-xs text-red-600">ÐÐ°ÑÐ¾Ð»Ð¸ Ð½Ðµ ÑÐ¾Ð²Ð¿Ð°Ð´Ð°ÑÑ</p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Ð¢ÐµÐ»ÐµÑÐ¾Ð½</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="+7 (999) 123-45-67"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ÐÑÐ´ÐµÐ»</label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="Ð Ð°Ð·ÑÐ°Ð±Ð¾ÑÐºÐ°"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-12 rounded-xl bg-blue-700 px-5 py-3.5 font-semibold text-white shadow-md shadow-blue-700/15 transition-colors duration-200 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30 active:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
              >
                {loading ? "Ð ÐµÐ³Ð¸ÑÑÑÐ°ÑÐ¸Ñ..." : "ÐÐ°ÑÐµÐ³Ð¸ÑÑÑÐ¸ÑÐ¾Ð²Ð°ÑÑÑÑ"}
              </button>
            </form>
          )}

          {/* ÐÐ¾Ð´ÑÐºÐ°Ð·ÐºÐ° Ð¿Ð¾ Ð²ÑÐ¾Ð´Ñ (Ð´ÐµÐ¼Ð¾-Ð´Ð°Ð½Ð½ÑÐµ Ð½Ð° ÑÐºÑÐ°Ð½Ðµ Ð°Ð²ÑÐ¾ÑÐ¸Ð·Ð°ÑÐ¸Ð¸ ÑÐºÑÑÑÑ) */}
        </div>
      </div>
    </div>
  );
}
