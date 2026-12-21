package com.openmausbot.companion.ui

import kotlin.test.assertEquals
import org.junit.Test

/** The desktop's `src/lib/aster-blobs.ts` answers, checked value for value. */
class AsterCompanionsTest {
    private fun hex(argb: Int) = "#%06X".format(argb and 0xFFFFFF)
    private fun hexes(p: AsterCompanions.Palette) = listOf(p.light, p.mid, p.deep, p.accent, p.ring).map(::hex)

    @Test
    fun `a bot without a chosen companion wears the one its id picks, as on the desktop`() {
        assertEquals("luma", AsterCompanions.bodyFor("bot-1", null, null))
        assertEquals("echo", AsterCompanions.bodyFor("Nimbus", null, null))
        assertEquals("echo", AsterCompanions.bodyFor("87b5ad83-0f39-4d7e-9477-af9537b8c2ba", null, null))
        assertEquals("luma", AsterCompanions.bodyFor("a", null, "hexagon"))
        assertEquals("orbit", AsterCompanions.bodyFor("a", null, "orbit"))
        assertEquals("luma", AsterCompanions.bodyFor(null, null, null))
    }

    @Test
    fun `a colour tints the palette exactly as the desktop does`() {
        assertEquals(listOf("#FDD9E0", "#F8969B", "#E06B53", "#F787BF", "#FDDEE0"), hexes(AsterCompanions.palette("orbit", "red")))
        assertEquals(listOf("#E3FFFE", "#A0FFD6", "#60F4AB", "#B4E2F9", "#DCFFF3"), hexes(AsterCompanions.palette("luma", "green")))
        // the companion's own colour, none, or an unknown name: the brand sheet
        assertEquals(AsterCompanions.palettes["nova"], AsterCompanions.palette("nova", "cyan"))
        assertEquals(AsterCompanions.palettes["nova"], AsterCompanions.palette("nova", null))
        assertEquals(AsterCompanions.palettes["nova"], AsterCompanions.palette("nova", "mauve"))
    }

    @Test
    fun `moods follow the mascot state, and busy alone decides thinking when known`() {
        fun all(s: MausState) = listOf(AsterCompanions.moodFor(s), AsterCompanions.moodFor(s, false), AsterCompanions.moodFor(s, true))
        assertEquals(listOf(AsterCompanions.Mood.SPEAKING, AsterCompanions.Mood.SPEAKING, AsterCompanions.Mood.SPEAKING), all(MausState.DICTATING))
        assertEquals(listOf(AsterCompanions.Mood.THINKING, AsterCompanions.Mood.IDLE, AsterCompanions.Mood.THINKING), all(MausState.THINKING))
        assertEquals(listOf(AsterCompanions.Mood.ALERT, AsterCompanions.Mood.ALERT, AsterCompanions.Mood.THINKING), all(MausState.SURPRISED))
        assertEquals(listOf(AsterCompanions.Mood.HAPPY, AsterCompanions.Mood.HAPPY, AsterCompanions.Mood.THINKING), all(MausState.PROUD))
        assertEquals(listOf(AsterCompanions.Mood.SLEEPY, AsterCompanions.Mood.SLEEPY, AsterCompanions.Mood.THINKING), all(MausState.DROWSY))
        assertEquals(listOf(AsterCompanions.Mood.THINKING, AsterCompanions.Mood.IDLE, AsterCompanions.Mood.THINKING), all(MausState.WORKING))
        assertEquals(listOf(AsterCompanions.Mood.IDLE, AsterCompanions.Mood.IDLE, AsterCompanions.Mood.THINKING), all(MausState.IDLE))
    }

    @Test
    fun `phases spread per bot as on the desktop`() {
        val p = AsterCompanions.phase("Nimbus")
        assertEquals(-0.247, p.floatDelayS, 1e-9)
        assertEquals(-4.198, p.blinkDelayS, 1e-9)
    }
}
