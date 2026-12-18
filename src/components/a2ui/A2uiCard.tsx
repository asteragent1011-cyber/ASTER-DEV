// One kind "a2ui" transcript message: the bot's interactive card. Submitting
// an event action posts the resolved action and data model to
// /api/threads/:id/a2ui-action; the server records it (the card turns
// read-only through the message.patch frame) and hands it to the bot.
import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api, type Message } from "@/state/store";
import { openExternalLink } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import { useIdeComposer } from "../ide/IdeComposerContext";
import { A2uiSurfaceRenderer, type A2uiEventAction } from "./A2uiSurfaceRenderer";

export function A2uiCard({ message, threadId }: { message: Message; threadId: string }) {
  const surface = message.a2ui;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Inside the IDE, ide.open buttons open files; elsewhere they stay off.
  const ide = useIdeComposer();
  if (!surface) return null;
  if (surface.deleted) {
    return <div className="text-[13px] italic text-ink-secondary">{t("a2ui.withdrawn")}</div>;
  }
  const resolved = surface.resolvedAction;
  const submit = async (action: A2uiEventAction) => {
    if (pending || resolved) return;
    setPending(true);
    setError(null);
    try {
      await api(`/api/threads/${threadId}/a2ui-action`, {
        method: "POST",
        body: JSON.stringify({
          messageId: message.id,
          surfaceId: surface.surfaceId,
          actionName: action.name,
          sourceComponentId: action.sourceComponentId,
          context: action.context,
          dataModel: action.dataModel,
          ...(action.userMessage ? { userMessage: action.userMessage } : {}),
        }),
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  return (
    <div
      className="w-full max-w-[640px] rounded-2xl border border-hairline/50 bg-card p-4"
      data-a2ui-message={message.id}
      aria-busy={pending || undefined}
    >
      <A2uiSurfaceRenderer
        surface={surface}
        readOnly={Boolean(resolved) || pending}
        onEvent={(action) => void submit(action)}
        onOpenUrl={(url) => void openExternalLink(url)}
        {...(ide ? { onOpenFile: ide.openAt } : {})}
      />
      {resolved && (
        <div className="mt-3 flex items-center gap-1.5 border-t border-hairline/40 pt-2.5 text-[13px] text-ink-secondary">
          <CheckCircle2 size={14} className="text-success" aria-hidden="true" />
          <span>{t("a2ui.submitted", { time: new Date(resolved.resolvedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })}</span>
        </div>
      )}
      {pending && <div className="mt-2 text-[13px] text-ink-secondary">{t("a2ui.sending")}</div>}
      {error && <div className="mt-2 text-[13px] text-danger" role="alert">{error}</div>}
    </div>
  );
}
