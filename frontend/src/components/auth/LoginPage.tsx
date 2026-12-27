import { useState, type FormEvent } from "react";
import { Shield, Lock } from "lucide-react";
import { authApi } from "../../api/auth";
import { LanguageSelector, useLanguage } from "../../i18n";
import { authError } from "./authError";
import SafetyGuide from "./SafetyGuide";
import { useStore } from "../../store";
import { Button, Input } from "../ui";

export default function LoginPage() {
  const { text } = useLanguage();
  const setAuthStatus = useStore((s) => s.setAuthStatus);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<ReturnType<typeof authError> | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    setLoading(true);
    setError(null);
    try {
      const status = await authApi.login(password);
      setAuthStatus(status.authenticated, status.using_default_password);
    } catch (err) {
      setError(authError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] bg-surface-900 flex overflow-y-auto p-4">
      <form
        onSubmit={handleSubmit}
        className="m-auto w-full max-w-sm bg-surface-800 border border-surface-600 rounded-xl p-6 shadow-xl"
      >
        <div className="flex items-center flex-wrap gap-2 mb-2">
          <Shield className="text-brand-500" size={22} />
          <span className="text-lg font-bold tracking-wider text-brand-500">ROSario</span>
          <div className="ml-auto"><LanguageSelector /></div>
        </div>
        <p className="text-xs text-gray-300 mb-5">
          {text.access}
        </p>

        <Input
          type="password"
          autoFocus
          label={text.password}
          autoComplete="current-password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint={error ? <span role="alert" className="text-red-400">{text[error]}</span> : undefined}
        />

        <Button
          type="submit"
          variant="primary"
          className="w-full mt-4 justify-center"
          icon={<Lock size={14} />}
          loading={loading}
          disabled={!password}
        >
          {text.signIn}
        </Button>
        <div className="mt-3 text-center"><SafetyGuide /></div>
      </form>
    </div>
  );
}
