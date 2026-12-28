import { AuthCard } from "../../components/auth-card";
import { LoginForm } from "../../components/auth-forms";

export default function Login() {
  return (
    <AuthCard title="Accedi">
      <LoginForm />
      <p className="text-xs text-muted">L&apos;accesso è solo su invito. Per una nuova password chiedi a un amministratore.</p>
    </AuthCard>
  );
}
