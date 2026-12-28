import { findInvite } from "../../../core/users";
import { services } from "../../../core/services";
import { AuthCard } from "../../../components/auth-card";
import { InviteForm } from "../../../components/auth-forms";

export const dynamic = "force-dynamic";

export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findInvite(services().db, token);
  return (
    <AuthCard title={invite ? `Ciao ${invite.name}` : "Invito non valido"}>
      {invite ? <InviteForm token={token} email={invite.email} />
        : <p>Il collegamento è scaduto o è già stato usato. Chiedine uno nuovo a un amministratore.</p>}
    </AuthCard>
  );
}
