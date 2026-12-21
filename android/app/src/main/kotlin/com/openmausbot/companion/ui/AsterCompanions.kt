package com.openmausbot.companion.ui

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * The ASTER companions (Luma, Nova, Orbit, Echo): which one a bot wears, its
 * swatches in the bot's colour, and which mood it shows. The Android half of
 * `src/lib/aster-blobs.ts`; the same rules, so a bot looks the same on the
 * phone as on the desktop. Plain Kotlin, unit-tested on the JVM.
 */
internal object AsterCompanions {
    val ids: List<String> = listOf("luma", "nova", "orbit", "echo")
    const val DEFAULT_ID: String = "luma"

    fun isCompanion(id: String?): Boolean = id != null && id in ids

    /** FNV-1a over UTF-16 units, as the desktop's `hash()`. */
    private fun hash(text: String): Long {
        var h = 0x811c9dc5.toInt()
        for (ch in text) {
            h = h xor ch.code
            h *= 0x01000193
        }
        return h.toLong() and 0xFFFFFFFFL
    }

    /** The companion a bot wears when it has not chosen one: stable per id. */
    fun forIdentity(identity: String): String = ids[(hash(identity) % ids.size).toInt()]

    /**
     * `botBodyFor`: a saved companion id is honoured; anything else (a retired
     * geometric body, or none) wears the companion the bot's id picks.
     */
    fun bodyFor(id: String?, name: String?, mascotBody: String?): String = when {
        isCompanion(mascotBody) -> mascotBody!!
        !id.isNullOrEmpty() -> forIdentity(id)
        !name.isNullOrEmpty() -> forIdentity(name)
        else -> DEFAULT_ID
    }

    /** A companion's swatches, ARGB: body gradient, accent, and ring. */
    data class Palette(val light: Int, val mid: Int, val deep: Int, val accent: Int, val ring: Int)

    /** The brand sheet's swatches. */
    val palettes: Map<String, Palette> = mapOf(
        "luma" to Palette(0xFFF6E3FF.toInt(), 0xFFBBA0FF.toInt(), 0xFF8466EE.toInt(), 0xFFF5B8F2.toInt(), 0xFFE9DCFF.toInt()),
        "nova" to Palette(0xFFD2F5FF.toInt(), 0xFF7DB4FF.toInt(), 0xFF5363F0.toInt(), 0xFF6FE3FF.toInt(), 0xFFCFEFFF.toInt()),
        "orbit" to Palette(0xFFD7E4FF.toInt(), 0xFF8FA4FF.toInt(), 0xFF5551E2.toInt(), 0xFF7FD1FF.toInt(), 0xFFDCE3FF.toInt()),
        "echo" to Palette(0xFFEEE5FF.toInt(), 0xFFA9A5FF.toInt(), 0xFF7A68F0.toInt(), 0xFF9FCBFF.toInt(), 0xFFE4DEFF.toInt()),
    )

    /** The bot colour each companion is drawn in untouched ("Original"). */
    val ownColors: Map<String, String> = mapOf("luma" to "purple", "nova" to "cyan", "orbit" to "blue", "echo" to "purple")

    private data class Hsl(val h: Double, val s: Double, val l: Double)

    private fun toHsl(argb: Int): Hsl {
        val r = ((argb shr 16) and 255) / 255.0
        val g = ((argb shr 8) and 255) / 255.0
        val b = (argb and 255) / 255.0
        val hi = max(r, max(g, b))
        val lo = min(r, min(g, b))
        val l = (hi + lo) / 2
        if (hi == lo) return Hsl(0.0, 0.0, l)
        val d = hi - lo
        val s = if (l > 0.5) d / (2 - hi - lo) else d / (hi + lo)
        val h = when (hi) {
            r -> (g - b) / d + (if (g < b) 6 else 0)
            g -> (b - r) / d + 2
            else -> (r - g) / d + 4
        }
        return Hsl(h * 60, s, l)
    }

    private fun fromHsl(c: Hsl): Int {
        fun k(n: Int) = (n + c.h / 30) % 12
        val a = c.s * min(c.l, 1 - c.l)
        fun f(n: Int): Int {
            val v = c.l - a * max(-1.0, min(k(n) - 3, min(9 - k(n), 1.0)))
            return (v * 255).roundToInt().coerceIn(0, 255)
        }
        return (0xFF shl 24) or (f(0) shl 16) or (f(8) shl 8) or f(4)
    }

    /**
     * `companionPalette`: the whole palette turned by the hue between the
     * companion's body and the bot's colour, keeping each swatch's lightness,
     * so gloss, highlight, shade and accent all survive the tint. The
     * companion's own colour, or none, draws the brand sheet untouched.
     */
    fun palette(body: String, color: String?): Palette {
        val base = palettes[body] ?: palettes.getValue(DEFAULT_ID)
        if (color == null || color == ownColors[body] || color !in MausPalette.names) return base
        val target = toHsl(MausPalette.argb(color))
        val turn = target.h - toHsl(base.mid).h
        fun tint(argb: Int): Int {
            val swatch = toHsl(argb)
            return fromHsl(Hsl((swatch.h + turn + 360) % 360, swatch.s * 0.65 + target.s * 0.35, swatch.l))
        }
        return Palette(tint(base.light), tint(base.mid), tint(base.deep), tint(base.accent), tint(base.ring))
    }

    /** The companion's moods (`AsterBlobState`). */
    enum class Mood { IDLE, THINKING, SPEAKING, HAPPY, SLEEPY, ALERT }

    private val happy = setOf(MausState.HAPPY, MausState.PROUD, MausState.EXCITED, MausState.CELEBRATE, MausState.LAUGHING, MausState.PLAYFUL, MausState.BOUNCING)
    private val sleepy = setOf(MausState.SLEEPING, MausState.DROWSY, MausState.BORED, MausState.POWERING_DOWN)
    private val alert = setOf(MausState.ALERTING, MausState.NOTIFYING, MausState.SURPRISED, MausState.SCARED)
    private val speaking = setOf(MausState.DICTATING, MausState.HUMMING)
    private val working = setOf(MausState.THINKING, MausState.SEARCHING, MausState.WORKING, MausState.LOADING, MausState.LISTENING, MausState.ORBIT, MausState.RADAR, MausState.PROGRESS, MausState.WRITING, MausState.UPLOADING, MausState.RECEIVING, MausState.SENDING)

    /**
     * `blobStateFor`: the mood for a bot's mascot state. When [busy] is known
     * it alone decides thinking; without it the state does.
     */
    fun moodFor(state: MausState, busy: Boolean? = null): Mood = when {
        state in speaking -> Mood.SPEAKING
        busy == true -> Mood.THINKING
        state in alert -> Mood.ALERT
        state in happy -> Mood.HAPPY
        state in sleepy -> Mood.SLEEPY
        busy == null && state in working -> Mood.THINKING
        else -> Mood.IDLE
    }

    /** `blobPhase`, in seconds: a roster never bobs or blinks in step. */
    data class Phase(val floatDelayS: Double, val blinkDelayS: Double)

    fun phase(identity: String): Phase {
        val h = hash(identity)
        return Phase(
            floatDelayS = -((h % 4600) / 1000.0),
            blinkDelayS = -(((h ushr 8) % 6200) / 1000.0),
        )
    }

    /** A living companion's temperament (`BLOB_PERSONALITY`); 1 is Luma's. */
    data class Personality(val squish: Double, val squishSpeed: Double, val orbitS: Double, val moonWeight: Double)

    val personalities: Map<String, Personality> = mapOf(
        "luma" to Personality(squish = 1.0, squishSpeed = 1.0, orbitS = 9.0, moonWeight = 0.0),
        "nova" to Personality(squish = 1.35, squishSpeed = 1.7, orbitS = 5.5, moonWeight = 0.0),
        "orbit" to Personality(squish = 0.85, squishSpeed = 0.9, orbitS = 11.0, moonWeight = 1.0),
        "echo" to Personality(squish = 0.75, squishSpeed = 0.6, orbitS = 14.0, moonWeight = 0.0),
    )
}
