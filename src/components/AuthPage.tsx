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

  // Кнопка-«глазик» показа/скрытия пароля
  const EyeToggle = ({ shown, onToggle }: { shown: boolean; onToggle: () => void }) => (
    <button
      type="button"
      onClick={onToggle}
      tabIndex={-1}
      aria-label={shown ? "Скрыть пароль" : "Показать пароль"}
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
        setError(result.error || "Ошибка входа");
      }
    } catch (error: any) {
      setError(error.message || "Ошибка входа");
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!name || !loginValue || !password) {
      setError("Заполните все обязательные поля");
      return;
    }
    if (password.length < 8) {
      setError("Пароль должен быть не менее 8 символов");
      return;
    }
    // Проверка ФИО: только буквы, пробелы и дефисы (кириллица/латиница), минимум два слова
    const fio = name.trim().replace(/\s+/g, " ");
    if (!/^[А-Яа-яЁёA-Za-z]+(?:[ -][А-Яа-яЁёA-Za-z]+)+$/.test(fio)) {
      setError("Укажите ФИО полностью: фамилия и имя (только буквы, без цифр и символов)");
      return;
    }
    if (!/[A-Za-zА-Яа-яЁё]/.test(password) || !/[0-9]/.test(password)) {
      setError("Пароль должен содержать хотя бы одну букву и одну цифру");
      return;
    }
    if (password2 !== password) {
      setError("Пароли не совпадают — проверьте поле «Подтверждение пароля»");
      return;
    }
    if (phone && !/^\+?[\d\s()-]{7,18}$/.test(phone.trim())) {
      setError("Телефон указан неверно (пример: +7 (999) 123-45-67)");
      return;
    }
    if (!department.trim()) {
      setError("Укажите отдел — он нужен для корректного отображения в системе");
      return;
    }

    setLoading(true);

    try {
      const result = await register(name, loginValue, password, phone, department);
      if (result.success) {
        onLogin();
      } else {
        setError(result.error || "Ошибка регистрации");
      }
    } catch (error: any) {
      setError(error.message || "Ошибка регистрации");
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
            {mode === "login" ? "Вход в систему" : "Регистрация"}
          </h1>
          <p className="mt-2 text-sm text-slate-600">Система управления видеоконференциями</p>
        </div>

        <div className="rounded-3xl border border-white/80 bg-white p-6 shadow-xl shadow-slate-900/10 sm:p-8">
          <div className="mb-6">
            <p className="text-center text-sm font-semibold text-slate-700">Авторизация сотрудника</p>
          </div>
          <div
            className="mb-5 grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1"
            role="group"
            aria-label="Выбор действия"
          >
            <button
              type="button"
              aria-pressed={mode === "login"}
              onClick={() => {
                setMode("login");
                setError("");
              }}
              className={`min-h-11 rounded-lg px-3 py-2 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                mode === "login"
                  ? "bg-blue-700 text-white shadow-sm"
                  : "text-slate-600 hover:bg-white hover:text-blue-700"
              }`}
            >
              Войти
            </button>
            <button
              type="button"
              aria-pressed={mode === "register"}
              onClick={() => {
                setMode("register");
                setError("");
              }}
              className={`min-h-11 rounded-lg px-3 py-2 text-sm font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                mode === "register"
                  ? "bg-blue-700 text-white shadow-sm"
                  : "text-slate-600 hover:bg-white hover:text-blue-700"
              }`}
            >
              Регистрация
            </button>
          </div>
          {mode === "register" && (
            <p className="mb-4 text-center text-sm text-gray-500">
              Создайте учётную запись сотрудника. Новая учётная запись получает обычную роль пользователя.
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
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Логин</label>
                <input
                  type="text"
                  required
                  value={loginValue}
                  onChange={(e) => setLoginValue(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="Введите логин"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Пароль</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-12 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                    placeholder="••••••••"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-12 rounded-xl bg-blue-700 px-5 py-3.5 font-semibold text-white shadow-md shadow-blue-700/15 transition-colors duration-200 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30 active:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
              >
                {loading ? "Вход..." : "Войти"}
              </button>
              <p className="text-center text-xs leading-5 text-slate-500">
                Забыли пароль? Обратитесь к администратору — он сможет сбросить пароль в разделе «Пользователи».
              </p>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">ФИО *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="Иванов Иван Иванович"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Логин *</label>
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
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Пароль *</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 pr-12 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                    minLength={8}
                    placeholder="Минимум 8 символов: буквы и цифры"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Подтверждение пароля *</label>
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
                    placeholder="Повторите пароль"
                  />
                  <EyeToggle shown={showPassword} onToggle={() => setShowPassword((v) => !v)} />
                </div>
                {password2 && password2 !== password && (
                  <p className="mt-1 text-xs text-red-600">Пароли не совпадают</p>
                )}
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Телефон</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="+7 (999) 123-45-67"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Отдел</label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-slate-900 outline-none transition-colors duration-200 placeholder:text-slate-400 hover:border-blue-300 focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10"
                  placeholder="Разработка"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-12 rounded-xl bg-blue-700 px-5 py-3.5 font-semibold text-white shadow-md shadow-blue-700/15 transition-colors duration-200 hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-500/30 active:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none"
              >
                {loading ? "Регистрация..." : "Зарегистрироваться"}
              </button>
            </form>
          )}

          {/* Подсказка по входу (демо-данные на экране авторизации скрыты) */}
        </div>
      </div>
    </div>
  );
}
