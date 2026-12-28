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
    <div className="fixed inset-0 z-[100] bg-surface-900 bg-[radial-gradient(ellipse_at_top,#103849,transparent_65%)] flex overflow-y-auto p-4">
      <form
        onSubmit={handleSubmit}
        className="m-auto w-full max-w-sm bg-surface-800 border border-surface-600 rounded-2xl p-7 shadow-2xl"
      >
        <div className="flex items-center flex-wrap gap-2 mb-2">
          <Shield className="text-brand-300" size={22} />
          <span className="text-lg font-bold tracking-wider text-brand-300">ROSario</span>
          <div className="ml-auto"><LanguageSelector /></div>
        </div>
        <p className="text-sm leading-relaxed text-gray-300 mb-6">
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
