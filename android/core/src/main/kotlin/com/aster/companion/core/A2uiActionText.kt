package com.aster.companion.core

/**
 * A submitted interactive (A2UI) card reaches the bot as a user line: one
 * sentence for people, then the protocol's action message in a trailing
 * ```a2ui-action fence for the model (desktop `shared/a2ui/action.ts`).
 * Display projection only: the stored line keeps the fence.
 */
object A2uiActionText {
    private const val FENCE = "\n\n```a2ui-action\n"

    /** The sentence a person reads; the text unchanged when it carries no action. */
    fun visible(text: String): String {
        val at = text.indexOf(FENCE).takeIf { it >= 0 } ?: return text
        return if (text.trimEnd().endsWith("```")) text.substring(0, at) else text
    }
}
