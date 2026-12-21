package com.aster.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals

class A2uiActionTextTest {
    private val line = "@Coach Submitted “log_checkin” from the card.\n\n```a2ui-action\n" +
        "{\"version\":\"1.0\",\"action\":{\"name\":\"log_checkin\"},\"dataModel\":{}}\n```"

    @Test
    fun `shows only the sentence of a submitted card`() {
        assertEquals("@Coach Submitted “log_checkin” from the card.", A2uiActionText.visible(line))
        assertEquals("@Coach Submitted “log_checkin” from the card.", AttachedMessageContent.parse(line).text)
    }

    @Test
    fun `leaves ordinary and unterminated text alone`() {
        assertEquals("hello", A2uiActionText.visible("hello"))
        val open = "note\n\n```a2ui-action\n{\"partial\":"
        assertEquals(open, A2uiActionText.visible(open))
    }

    @Test
    fun `an unknown card kind decodes and shows its fallback text`() {
        val message = CompanionJson.decodeFromString(
            Message.serializer(),
            """{"id":"m","role":"bot","kind":"a2ui","at":1,"text":"Interactive card — Mood.","a2ui":{"surfaceId":"s","components":[]}}""",
        )
        assertEquals(Message.Kind.UNKNOWN, message.kind)
        assertEquals("Interactive card — Mood.", message.text)
    }
}
