package com.openmausbot.companion.ui

import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.platform.InfiniteAnimationPolicy
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlinx.coroutines.flow.collectLatest

/**
 * An ASTER companion, drawn as on the desktop (`AsterBlobAvatar.tsx`): a glossy
 * body in the companion's palette, a dark visor with two glowing eyes, and the
 * body's tilted ring with its moons passing behind and in front of it.
 *
 * Three costs, picked by the caller:
 * - `animated = false`: one still frame. For rows of a list.
 * - animated: it floats and blinks (the desktop's CSS loops), out of phase per bot.
 * - `living = true`: the home's hero. The body breathes like jelly, the face trails
 *   it, and the moons orbit the ring. One per screen.
 *
 * Every animation reads a frame clock inside the canvas, so a tick repaints the
 * avatar without recomposing the row, and the clock stops while the avatar is off
 * screen or Android's animator scale is zero (Remove animations). It is an
 * infinite animation, so UI tests see it settle instead of waiting forever.
 */
@Composable
internal fun AsterBlobAvatar(
    body: String,
    size: Dp,
    color: String? = null,
    mood: AsterCompanions.Mood = AsterCompanions.Mood.IDLE,
    animated: Boolean = true,
    living: Boolean = false,
    identity: String = body,
    contentDescription: String? = null,
    modifier: Modifier = Modifier,
) {
    val companion = if (AsterCompanions.isCompanion(body)) body else AsterCompanions.DEFAULT_ID
    val palette = remember(companion, color) { AsterCompanions.palette(companion, color) }
    val phase = remember(identity) { AsterCompanions.phase(identity) }
    val clock = remember { MausFrameClock() }
    var moving by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(true) }
    // Remove animations sets the animator scale to 0. Compose's own
    // MotionDurationScale follows it on a device; the setting is read too, so a
    // still companion never asks for a frame wherever that signal is missing.
    val context = LocalContext.current
    val systemStill = remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }

    LaunchedEffect(animated, systemStill) {
        val durationScale = coroutineContext[MotionDurationScale]
        snapshotFlow { animated && !systemStill && shown && (durationScale?.scaleFactor ?: 1f) > 0f }
            .collectLatest { live ->
                moving = live
                if (!live) return@collectLatest
                val loop: suspend () -> Unit = { while (true) withFrameNanos(clock.onFrame) }
                // tests run with a policy that ends infinite animations
                val policy = coroutineContext[InfiniteAnimationPolicy]
                if (policy == null) loop() else policy.onInfiniteOperation(loop)
            }
    }

    val described = if (contentDescription == null) {
        modifier.semantics { }
    } else {
        modifier.semantics { this.contentDescription = contentDescription }
    }
    Canvas(
        modifier = described
            .size(size)
            .onGloballyPositioned { shown = !it.boundsInWindow().isEmpty },
    ) {
        val now = clock.nanos.longValue
        val seconds = if (moving) now / 1e9 else null
        drawAsterBlob(
            AsterBlobFrame(
                body = companion,
                palette = palette,
                mood = mood,
                seconds = seconds,
                living = living && size >= COMPACT_AT,
                phase = phase,
            ),
        )
    }
}

/** What one frame of a companion needs; [seconds] null draws it still. */
internal data class AsterBlobFrame(
    val body: String,
    val palette: AsterCompanions.Palette,
    val mood: AsterCompanions.Mood,
    val seconds: Double?,
    val living: Boolean,
    val phase: AsterCompanions.Phase,
)

/** Below this the details would be noise: drop them and let the face fill. */
internal val COMPACT_AT = 36.dp

private const val FACE_BOX = MausSilhouette.FACE_BOX
/** Room around the body for rings, moons and particles at full detail. */
private const val PAD = 36f
private const val COMPACT_PAD = 6f
/** The ring's centre in face-box units, as the desktop tilts it about. */
private const val RCX = 114f
private const val RCY = 124f

private data class Ring(val rx: Float, val ry: Float, val tilt: Float, val width: Float)

private val RINGS = mapOf(
    "orbit" to Ring(146f, 40f, -14f, 3f),
    "luma" to Ring(140f, 34f, -16f, 2.5f),
    "nova" to Ring(150f, 30f, 8f, 1.6f),
)
/** A living companion's ring when its body draws none (Echo). */
private val LIVING_RING = Ring(144f, 34f, -12f, 2.4f)

private enum class Tone { ACCENT, MID, LIGHT }
private data class Orbiter(val at: Float, val r: Float, val tone: Tone)

private val ORBITERS = mapOf(
    "luma" to listOf(Orbiter(0f, 9f, Tone.ACCENT), Orbiter(0.55f, 7f, Tone.MID)),
    "nova" to listOf(Orbiter(0.1f, 6f, Tone.ACCENT), Orbiter(0.6f, 5f, Tone.ACCENT)),
    "orbit" to listOf(Orbiter(0f, 14f, Tone.MID), Orbiter(0.36f, 9f, Tone.ACCENT), Orbiter(0.68f, 11f, Tone.ACCENT)),
    "echo" to listOf(Orbiter(0.2f, 8f, Tone.MID), Orbiter(0.7f, 6f, Tone.LIGHT)),
)

private const val STAR =
    "M16,1.5c1.1,7.6 6.9,13.4 14.5,14.5 -7.6,1.1 -13.4,6.9 -14.5,14.5C14.9,22.9 9.1,17.1 1.5,16 9.1,14.9 14.9,9.1 16,1.5Z"
private val starPath: Path by lazy { MausSilhouette.parse(STAR) }

private val VISOR_CORE = Color(0xFF2A2C66)
private val VISOR_EDGE = Color(0xFF14163A)

private fun AsterCompanions.Palette.tone(tone: Tone): Color = Color(
    when (tone) {
        Tone.ACCENT -> accent
        Tone.MID -> mid
        Tone.LIGHT -> light
    },
)

/** A repeating 0..1 phase of [periodS] seconds, offset by [delayS] (negative = ahead). */
private fun cycle(seconds: Double, periodS: Double, delayS: Double): Double {
    val t = (seconds - delayS) / periodS
    return t - kotlin.math.floor(t)
}

/** ease-in-out over a 0..1..0 swing: the CSS `alternate`/50% keyframe shape. */
private fun swing(p: Double): Float = ((1 - cos(2 * PI * p)) / 2).toFloat()

internal fun DrawScope.drawAsterBlob(frame: AsterBlobFrame) {
    val compact = size.minDimension < COMPACT_AT.toPx()
    val pad = if (compact) COMPACT_PAD else PAD
    val unit = size.minDimension / (FACE_BOX + pad * 2)
    val t = frame.seconds
    val mood = frame.mood
    val palette = frame.palette
    val personality = AsterCompanions.personalities.getValue(frame.body)

    // The desktop's float: 4.6 s (faster while it thinks or speaks), up 5px.
    val floatS = when (mood) {
        AsterCompanions.Mood.THINKING -> 2.8
        AsterCompanions.Mood.SPEAKING -> 2.2
        else -> 4.6
    }
    val bob = if (t == null || frame.living) 0f else swing(cycle(t, floatS, frame.phase.floatDelayS))
    val lift = -5.dp.toPx() * bob

    // Blink: shut for a moment near the end of each 6.2 s lap.
    val blink = if (t == null) 1f else {
        val p = cycle(t, 6.2, frame.phase.blinkDelayS)
        if (p in 0.93..0.98) 1f - 0.88f * (1f - kotlin.math.abs(((p - 0.955) / 0.025).toFloat())).coerceIn(0f, 1f) else 1f
    }

    // Living: jelly squash and stretch that keeps its volume, a face that trails it,
    // and the lap the moons have run.
    val breath = (t ?: 0.0) * personality.squishSpeed - frame.phase.floatDelayS
    val sx = if (frame.living && t != null) {
        (1 + personality.squish * (0.028 * sin(breath * 1.8) + 0.01 * sin(breath * 3.1 + 1.1))).toFloat()
    } else {
        1f + 0.012f * bob
    }
    val sy = if (frame.living && t != null) 1f / sx else 1f - 0.01f * bob
    val thinking = mood == AsterCompanions.Mood.THINKING
    val lookX = (if (thinking) 4f else 0f) +
        if (frame.living && t != null) (1.2 * personality.squish * sin(breath * 1.8 - 0.9)).toFloat() else 0f
    val lookY = (if (thinking) -4f else 0f) +
        if (frame.living && t != null) (2 * personality.squish * sin(breath * 1.8 - 1.2)).toFloat() else 0f
    val pace = if (thinking) 2.4 else 1.0
    val lap = if (frame.living && t != null) t / personality.orbitS * pace else 0.0

    val ring = if (compact) null else RINGS[frame.body] ?: if (frame.living) LIVING_RING else null
    val orbiters = if (frame.living && ring != null) ORBITERS.getValue(frame.body) else emptyList()
    val swingAmount = 0.35 * personality.moonWeight
    fun angle(turns: Double): Double {
        val u = 2 * PI * turns
        return u - swingAmount * cos(u)
    }
    val ringTilt = (ring?.tilt ?: 0f) + if (frame.living && t != null) {
        val lead = angle((orbiters.firstOrNull()?.at ?: 0f) + lap)
        (5 * sin(breath * 0.5) + personality.moonWeight * 5 * cos(lead)).toFloat()
    } else if (t != null && ring != null) {
        // the resting ring sways 3° each way over 11 s
        -3f + 6f * swing(cycle(t, 11.0, frame.phase.floatDelayS))
    } else {
        0f
    }

    translate(top = lift) {
        translate(left = (size.width - (FACE_BOX + pad * 2) * unit) / 2 + pad * unit, top = (size.height - (FACE_BOX + pad * 2) * unit) / 2 + pad * unit) {
            scale(unit, unit, pivot = Offset.Zero) {
                if (ring != null) drawRingHalf(ring, ringTilt, palette, front = false, frame.living, orbiters, lap, ::angle)
                scale(sx, sy, pivot = Offset(FACE_BOX / 2, FACE_BOX * if (frame.living) 0.92f else 0.6f)) {
                    drawBody(frame, compact, mood, blink, lookX, lookY)
                }
                if (ring != null) drawRingHalf(ring, ringTilt, palette, front = true, frame.living, orbiters, lap, ::angle)
                if (!compact) drawExtras(frame, t)
            }
        }
    }
}

private fun DrawScope.drawRingHalf(
    ring: Ring,
    tilt: Float,
    palette: AsterCompanions.Palette,
    front: Boolean,
    living: Boolean,
    orbiters: List<Orbiter>,
    lap: Double,
    angle: (Double) -> Double,
) {
    val ringColor = Color(palette.ring)
    rotate(tilt, pivot = Offset(RCX, RCY)) {
        val oval = Rect(RCX - ring.rx, RCY - ring.ry, RCX + ring.rx, RCY + ring.ry)
        // The far half is the top of the ellipse (180°..360°), the near half the bottom.
        val start = if (front) 0f else 180f
        if (living) {
            drawArc(ringColor.copy(alpha = if (front) 0.22f else 0.14f), start, 180f, false, oval.topLeft, oval.size,
                style = Stroke(width = ring.width * 5, cap = StrokeCap.Round))
        }
        drawArc(ringColor.copy(alpha = if (front) 0.85f else 0.5f), start, 180f, false, oval.topLeft, oval.size,
            style = Stroke(width = ring.width))
        for (o in orbiters) {
            val theta = angle(o.at + lap)
            val s = sin(theta).toFloat()
            if (front != (s >= 0f)) continue
            val center = Offset(RCX + ring.rx * cos(theta).toFloat(), RCY + ring.ry * s)
            val alpha = if (front) 1f else 0.55f + 0.45f * (1 + s)
            val r = o.r * (0.8f + 0.2f * s)
            drawMoon(center, r, palette.tone(o.tone), Color(palette.mid), alpha.coerceIn(0f, 1f), halo = true)
        }
        if (!living && front) {
            // the resting moons, where the brand sheet puts them
            when {
                ring == RINGS["luma"] -> {
                    drawMoon(Offset(RCX + ring.rx * 0.96f, RCY - 10), 9f, Color(palette.accent), Color(palette.mid))
                    drawMoon(Offset(RCX - ring.rx * 0.6f, RCY + ring.ry * 0.8f), 7f, Color(palette.mid), Color(palette.mid))
                }
                ring == RINGS["orbit"] -> {
                    drawMoon(Offset(RCX - ring.rx * 0.98f, RCY + 4), 14f, Color(palette.mid), Color(palette.mid))
                    drawMoon(Offset(RCX + ring.rx * 0.9f, RCY - 14), 9f, Color(palette.accent), Color(palette.mid))
                    drawMoon(Offset(RCX + ring.rx * 0.42f, RCY + ring.ry * 0.9f), 11f, Color(palette.accent), Color(palette.mid))
                }
                ring == RINGS["nova"] -> {
                    drawMoon(Offset(RCX - ring.rx * 0.9f, RCY + 10), 5f, Color(palette.accent), Color(palette.mid))
                    drawMoon(Offset(RCX + ring.rx * 0.97f, RCY - 4), 4f, Color(palette.accent), Color(palette.mid))
                }
            }
        }
    }
}

private fun DrawScope.drawMoon(center: Offset, r: Float, tint: Color, mid: Color, alpha: Float = 1f, halo: Boolean = false) {
    if (halo) drawCircle(tint.copy(alpha = 0.18f * alpha), r * 1.9f, center)
    drawCircle(
        Brush.radialGradient(listOf(Color.White, mid), center = Offset(center.x - r * 0.3f, center.y - r * 0.4f), radius = r * 1.4f),
        r, center, alpha = alpha,
    )
    drawCircle(tint.copy(alpha = 0.45f * alpha), r, center)
    drawCircle(Color.White.copy(alpha = 0.72f * alpha), r * 0.35f, Offset(center.x - r * 0.35f, center.y - r * 0.35f))
}

private fun DrawScope.drawBody(
    frame: AsterBlobFrame,
    compact: Boolean,
    mood: AsterCompanions.Mood,
    blink: Float,
    lookX: Float,
    lookY: Float,
) {
    val palette = frame.palette
    val outline = MausSilhouette.inFaceBox(frame.body)
    val bounds = MausSilhouette.faceBoxBounds(frame.body)
    val anchor = MausSilhouette.anchor(frame.body)
    val reach = max(bounds.width, bounds.height)

    // Echo is layered: a second, lighter shell behind the first.
    if (frame.body == "echo") {
        translate(-18f, -10f) {
            scale(1.08f, 1.08f, pivot = Offset.Zero) {
                drawPath(outline, Color(palette.mid), alpha = 0.6f)
                drawPath(outline, Color.White.copy(alpha = 0.35f * 0.6f), style = Stroke(width = 2f))
            }
        }
    }
    drawPath(
        outline,
        Brush.radialGradient(
            0f to Color(palette.light), 0.48f to Color(palette.mid), 1f to Color(palette.deep),
            center = Offset(bounds.left + bounds.width * 0.34f, bounds.top + bounds.height * 0.28f),
            radius = reach * 0.78f,
        ),
    )
    clipPath(outline) {
        drawRect(
            Brush.radialGradient(
                listOf(Color(palette.accent).copy(alpha = 0.55f), Color(palette.accent).copy(alpha = 0f)),
                center = Offset(FACE_BOX * 0.78f, FACE_BOX * 0.82f),
                radius = FACE_BOX * 0.55f,
            ),
            size = Size(FACE_BOX, FACE_BOX),
        )
        drawRect(
            Brush.radialGradient(
                listOf(Color.White.copy(alpha = 0.75f), Color.White.copy(alpha = 0f)),
                center = Offset(FACE_BOX * 0.32f, FACE_BOX * 0.22f),
                radius = FACE_BOX * 0.42f,
            ),
            size = Size(FACE_BOX, FACE_BOX),
        )
    }
    drawPath(outline, Color.White.copy(alpha = 0.28f), style = Stroke(width = if (compact) 3f else 2f))

    // The visor and its two glowing eyes.
    val face = if (compact) 1.25f else 1f
    val eyeR = 7.5f * face
    val eyeGap = 15f * face
    val visorCenter = Offset(anchor.x, anchor.y - 4f)
    val visor = Size(94f * face, 62f * face)
    drawOval(
        Brush.radialGradient(
            listOf(VISOR_CORE, VISOR_EDGE),
            center = Offset(visorCenter.x, visorCenter.y - visor.height * 0.1f),
            radius = visor.width * 0.65f,
        ),
        topLeft = Offset(visorCenter.x - visor.width / 2, visorCenter.y - visor.height / 2),
        size = visor,
        alpha = 0.92f,
    )
    translate(visorCenter.x + lookX, visorCenter.y + lookY) {
        when (mood) {
            AsterCompanions.Mood.HAPPY -> {
                // the sheet's closed ^ ^ eyes
                for (x in listOf(-eyeGap, eyeGap)) {
                    val arc = Path().apply {
                        moveTo(x - eyeR, eyeR * 0.5f)
                        quadraticTo(x, -eyeR * 1.1f, x + eyeR, eyeR * 0.5f)
                    }
                    drawPath(arc, Color.White, style = Stroke(width = eyeR * 0.75f, cap = StrokeCap.Round))
                }
            }
            else -> {
                val (ex, ey) = when (mood) {
                    AsterCompanions.Mood.SLEEPY -> 1f to 0.3f
                    AsterCompanions.Mood.ALERT -> 1.18f to 1.18f
                    else -> 1f to blink
                }
                for (x in listOf(-eyeGap, eyeGap)) {
                    val eye = Offset(x, 0f)
                    if (!compact) {
                        drawCircle(
                            Brush.radialGradient(listOf(Color.White.copy(alpha = 0.9f), Color.White.copy(alpha = 0f)), eye, eyeR * 2),
                            eyeR * 2, eye, alpha = 0.45f,
                        )
                    }
                    scale(ex, ey, pivot = eye) { drawCircle(Color.White, eyeR, eye) }
                }
            }
        }
    }
}

/** The body's own extras: Luma's star, Nova's top moon, the sparks around them. */
private fun DrawScope.drawExtras(frame: AsterBlobFrame, t: Double?) {
    val palette = frame.palette
    fun twinkle(i: Int): Float = if (t == null) 0.85f else 0.35f + 0.5f * (1 - swing(cycle(t, 3.4, -i * 0.7)))
    fun sparks(points: List<Triple<Float, Float, Float>>) = points.forEachIndexed { i, (x, y, r) ->
        drawCircle(Color(palette.ring), r, Offset(x, y), alpha = twinkle(i))
    }
    when (frame.body) {
        "luma" -> {
            translate(178f, 6f) {
                scale(1.6f, 1.6f, pivot = Offset.Zero) {
                    drawPath(starPath, Color(palette.accent))
                    translate(4f, 4f) { scale(0.5f, 0.5f, pivot = Offset.Zero) { drawPath(starPath, Color.White, alpha = 0.35f) } }
                }
            }
            sparks(listOf(Triple(-10f, 70f, 2.5f), Triple(220f, 196f, 2f)))
        }
        "nova" -> {
            drawMoon(Offset(176f, -14f), 15f, Color(palette.mid), Color(palette.mid))
            sparks(listOf(Triple(14f, 30f, 3f), Triple(226f, 172f, 2.5f), Triple(196f, 36f, 2f)))
        }
        "orbit" -> sparks(listOf(Triple(30f, 14f, 2f), Triple(212f, 210f, 2.5f)))
        "echo" -> {
            drawOval(Color(palette.mid), Offset(4f - 7f, 58f - 11f), Size(14f, 22f), alpha = 0.8f * twinkle(0))
            drawOval(Color(palette.light), Offset(226f - 9f, 92f - 12f), Size(18f, 24f), alpha = 0.8f * twinkle(1))
            drawOval(Color(palette.mid), Offset(96f - 13f, 240f - 6f), Size(26f, 12f), alpha = 0.7f * twinkle(2))
        }
    }
}
