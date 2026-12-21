package com.openmausbot.companion.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.ui.graphics.luminance
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.R

/**
 * The ASTER look, ported from the desktop's `--aster-*` tokens and `.aster-*`
 * surfaces in `src/styles.css`.
 *
 * The desktop paints it over its two default skins only — Midnight for dark,
 * Daylight for light — and every other skin keeps its own ground and accent.
 * The port keeps that rule: [AppearanceSkin.asterLook] is null for the other
 * six, and every surface that reads [LocalAsterLook] falls back to exactly
 * what it drew before.
 *
 * Android has no backdrop blur below API 31 (see `Chrome.kt`), so the
 * desktop's 36 % frosted fill would leave text over a scrolling list
 * unreadable. The fills here are the desktop's tints at a much higher
 * opacity: the same colour, rim and highlight, legible without the blur.
 */
@Immutable
data class AsterLook(
    val isDark: Boolean,
    /** The ground the atmosphere is laid on, and what scrims fade from. */
    val ground: Color,
    val violet: Color,
    val blue: Color,
    val glassFill: Color,
    val glassBorder: Color,
    val glassHighlight: Color,
    val glassShadow: Color,
    val chipFill: Color,
) {
    /** `.aster-send` and `.aster-gradient-text`: violet into blue. */
    val accentBrush: Brush get() = Brush.linearGradient(listOf(violet, blue))

    companion object {
        val Midnight = AsterLook(
            isDark = true,
            ground = Color(0xFF0B0D2A),
            violet = Color(0xFFA99BFF),
            blue = Color(0xFF8B9BFF),
            glassFill = Color(0xFF22245A).copy(alpha = 0.90f),
            glassBorder = Color(0xFFAAB0FF).copy(alpha = 0.18f),
            glassHighlight = Color.White.copy(alpha = 0.10f),
            glassShadow = Color(0xFF040418),
            chipFill = Color(0xFF282A60).copy(alpha = 0.70f),
        )
        val Daylight = AsterLook(
            isDark = false,
            ground = Color(0xFFF6F1EC),
            violet = Color(0xFF8B7CF6),
            blue = Color(0xFF7AA7FF),
            glassFill = Color.White.copy(alpha = 0.86f),
            glassBorder = Color.White.copy(alpha = 0.90f),
            glassHighlight = Color.White,
            glassShadow = Color(0xFF4C488C),
            chipFill = Color.White.copy(alpha = 0.72f),
        )
    }
}

/** The desktop draws the ASTER home over Midnight and Daylight only. */
fun AppearanceSkin.asterLook(): AsterLook? = when (this) {
    AppearanceSkin.MIDNIGHT -> AsterLook.Midnight
    AppearanceSkin.DAYLIGHT -> AsterLook.Daylight
    else -> null
}

/** Null under every skin the ASTER look does not cover. */
val LocalAsterLook = staticCompositionLocalOf<AsterLook?> { null }

/**
 * `.glass-ground` on the ASTER skins: the ground, the desktop's wallpaper
 * under a wash, and soft planets rising from the edges. Drawn once per size;
 * nothing here animates.
 */
@Composable
fun AsterBackdrop(look: AsterLook, modifier: Modifier = Modifier) {
    Box(modifier = modifier.background(look.ground)) {
        Image(
            painter = painterResource(if (look.isDark) R.drawable.aster_wallpaper_dark else R.drawable.aster_wallpaper_light),
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.matchParentSize(),
        )
        Box(
            modifier = Modifier.matchParentSize().drawWithCache {
                val w = size.width
                val h = size.height
                val unit = minOf(w, h)
                fun planet(center: Offset, radius: Float, vararg stops: Pair<Float, Color>) =
                    Brush.radialGradient(*stops, center = center, radius = radius)
                // The wash that pulls the wallpaper toward the palette, then
                // the planets, bottom layer first as the CSS lists them last.
                val layers = if (look.isDark) {
                    listOf(
                        Brush.verticalGradient(listOf(Color(0xDB0C0E2E), Color(0xD10E0E32))),
                        planet(Offset(w * 0.62f, h * 0.38f), unit * 0.9f,
                            0f to Color(0x385C60E6), 1f to Color.Transparent),
                        planet(Offset(w * 0.82f, h * 0.88f), unit * 0.24f,
                            0f to Color(0x665A46AA), 1f to Color.Transparent),
                        planet(Offset(w * 1.0f, h * 0.06f), unit * 0.62f,
                            0f to Color(0x73544EAA), 0.8f to Color(0x402C2C78), 0.97f to Color(0x4D8C82FF), 1f to Color.Transparent),
                        planet(Offset(w * 0.03f, h * 1.04f), unit * 0.75f,
                            0f to Color(0x8C7A68D6), 0.75f to Color(0x59463CA0), 0.97f to Color(0x66AA96FF), 1f to Color.Transparent),
                    )
                } else {
                    listOf(
                        Brush.verticalGradient(listOf(Color(0xCCFAF5F0), Color(0xD1F8F1EE))),
                        planet(Offset(w * 0.7f, h * 0.3f), unit * 0.9f,
                            0f to Color(0xCCFFF4EC), 1f to Color.Transparent),
                        planet(Offset(w * 1.04f, h * 0.04f), unit * 0.7f,
                            0f to Color(0xBFECE2FA), 0.85f to Color(0x66FAEEE4), 1f to Color.Transparent),
                        planet(Offset(w * -0.04f, h * 1.04f), unit * 0.95f,
                            0f to Color(0xE6F4DCCE), 0.8f to Color(0x8CE8D6EC), 0.97f to Color(0xB3FFFFFF), 1f to Color.Transparent),
                        planet(Offset(w * 0.61f, h * 0.36f), unit * 0.46f,
                            0f to Color(0x80FFFFFF), 0.7f to Color(0x73FAE4D6), 0.96f to Color(0xA6FFFFFF), 1f to Color.Transparent),
                    )
                }
                onDrawBehind { layers.forEach { drawRect(it) } }
            },
        )
    }
}

/**
 * A frosted ASTER surface — `.aster-card`: tinted fill, hairline rim, a top
 * highlight, and a shadow tinted toward the palette.
 */
internal fun Modifier.asterGlass(look: AsterLook, shape: Shape, elevation: Dp): Modifier = this
    .shadow(
        elevation = elevation * 2,
        shape = shape,
        clip = false,
        ambientColor = look.glassShadow,
        spotColor = look.glassShadow,
    )
    .background(look.glassFill, shape)
    .background(
        Brush.verticalGradient(0f to look.glassHighlight.copy(alpha = look.glassHighlight.alpha * 0.35f), 0.5f to Color.Transparent),
        shape,
    )
    .border(1.dp, look.glassBorder, shape)

/** The four moods the hero companion moves in, as on the desktop. */
enum class AsterMood { IDLE, LISTENING, THINKING, RESPONDING }

/** `companionMood` in `src/lib/aster-companion.ts`. */
fun asterMood(busy: Boolean, typing: Boolean, streaming: Boolean): AsterMood = when {
    busy -> if (streaming) AsterMood.RESPONDING else AsterMood.THINKING
    typing -> AsterMood.LISTENING
    else -> AsterMood.IDLE
}

/** `greetingFor` in `src/lib/aster-companion.ts`. */
fun asterGreeting(hour: Int): String = when (hour) {
    in 5..11 -> "morning"
    in 12..16 -> "afternoon"
    else -> "evening"
}

fun asterStatusLabel(mood: AsterMood): String = when (mood) {
    AsterMood.IDLE -> "Here with you"
    AsterMood.LISTENING -> "Listening…"
    AsterMood.THINKING -> "Thinking…"
    AsterMood.RESPONDING -> "Responding…"
}

/** The ASTER logo: the lavender blob on its navy tile with the sparkle
 * (res/drawable/ic_aster_logo.xml, generated from shared/aster-logo.ts). */
@Composable
fun AsterMark(size: Dp, modifier: Modifier = Modifier) {
    Image(
        painter = painterResource(R.drawable.ic_aster_logo),
        contentDescription = null,
        modifier = modifier.size(size),
    )
}

/** The hero companion's mood for the conversation's (`companionMood`). */
internal fun AsterMood.companionMood(): AsterCompanions.Mood = when (this) {
    AsterMood.THINKING -> AsterCompanions.Mood.THINKING
    AsterMood.RESPONDING -> AsterCompanions.Mood.SPEAKING
    AsterMood.IDLE, AsterMood.LISTENING -> AsterCompanions.Mood.IDLE
}

/**
 * The conversation's companion, living: the bot's own (`MascotCentrepiece`'s
 * living `AsterBlobAvatar` on the desktop). With animations switched off in
 * the system, it holds still.
 */
@Composable
private fun AsterHeroCompanion(body: String, color: String?, identity: String, mood: AsterMood, size: Dp) {
    AsterBlobAvatar(
        body = body,
        size = size,
        color = color,
        mood = mood.companionMood(),
        living = true,
        identity = identity,
        contentDescription = "ASTER companion, ${mood.name.lowercase()}",
    )
}

/**
 * The home of an empty conversation — `MascotCentrepiece` on the desktop: the
 * companion, a greeting, a headline, who is here, and how they are. Purely
 * presentation; it is drawn only while the transcript is empty and reads
 * nothing it is not handed.
 *
 * Drawn under every skin, as the desktop draws its hero: the skins the ASTER
 * look does not cover borrow Midnight or Daylight for the companion's glass.
 * It scrolls itself, inside its measured box, so the box keeps a finite height
 * to centre the companion in and to tell a landscape phone apart.
 */
@Composable
fun AsterHero(
    name: String,
    mood: AsterMood,
    hour: Int,
    modifier: Modifier = Modifier,
    /** The companion the bot wears (`AsterCompanions.bodyFor`) and its colour. */
    body: String = AsterCompanions.DEFAULT_ID,
    color: String? = null,
    identity: String = name,
) {
    val look = LocalAsterLook.current ?: asterLookFor(MaterialTheme.colorScheme.surface)
    BoxWithConstraints(modifier = modifier.testTag("aster-hero")) {
        val layout = asterHeroLayout(maxWidth, maxHeight)
        val content = Modifier
            .verticalScroll(rememberScrollState())
            .fillMaxWidth()
            .heightIn(min = maxHeight)
            .padding(horizontal = 24.dp)
        if (layout.wide) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(20.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
                modifier = content,
            ) {
                AsterHeroCompanion(body, color, identity, mood, layout.mascot)
                AsterHeroWords(look, name, mood, hour, centered = false)
            }
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
                modifier = content,
            ) {
                AsterHeroCompanion(body, color, identity, mood, layout.mascot)
                AsterHeroWords(look, name, mood, hour, centered = true)
            }
        }
    }
}

/** The ASTER look a skin without one borrows for the hero: by how dark it is. */
internal fun asterLookFor(surface: Color): AsterLook =
    if (surface.luminance() < 0.5f) AsterLook.Midnight else AsterLook.Daylight

/** How the hero lays out in the space it is given. */
internal data class AsterHeroLayout(val wide: Boolean, val mascot: Dp)

/**
 * Landscape on a phone puts the companion beside the words, smaller; upright,
 * it stands above them at most half the space, so the words still fit.
 */
internal fun asterHeroLayout(maxWidth: Dp, maxHeight: Dp): AsterHeroLayout {
    val wide = maxWidth > maxHeight && maxHeight < 480.dp
    val mascot = if (wide) {
        (maxHeight * 0.5f).coerceIn(90.dp, 160.dp)
    } else {
        minOf(maxWidth * 0.5f, maxHeight * 0.4f).coerceIn(120.dp, 220.dp)
    }
    return AsterHeroLayout(wide, mascot)
}

@Composable
private fun AsterHeroWords(look: AsterLook, name: String, mood: AsterMood, hour: Int, centered: Boolean) {
    val align = if (centered) TextAlign.Center else TextAlign.Start
    Column(
        horizontalAlignment = if (centered) Alignment.CenterHorizontally else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.widthIn(max = 420.dp),
    ) {
        Text(
            text = "GOOD ${asterGreeting(hour).uppercase()},",
            fontSize = 12.sp,
            letterSpacing = 1.sp,
            fontWeight = FontWeight.Medium,
            color = secondaryTint,
            textAlign = align,
        )
        Text(
            text = buildAnnotatedString {
                append("Let’s create something amazing ")
                withStyle(SpanStyle(brush = look.accentBrush, fontWeight = FontWeight.Normal)) { append("today.") }
            },
            fontSize = 28.sp,
            lineHeight = 32.sp,
            fontWeight = FontWeight.Light,
            letterSpacing = (-0.4).sp,
            textAlign = align,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
            text = "I’m $name — your AI companion. Ask me anything, plan, build, or just have a chat.",
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = secondaryTint,
            textAlign = align,
        )
        Row(
            modifier = Modifier
                .asterGlass(look, CircleShape, 1.dp)
                .padding(horizontal = 12.dp, vertical = 5.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .size(6.dp)
                    .background(
                        if (mood == AsterMood.IDLE) MaterialTheme.colorScheme.tertiary else look.violet,
                        CircleShape,
                    ),
            )
            Text(asterStatusLabel(mood), fontSize = 12.sp, fontWeight = FontWeight.Medium, color = secondaryTint)
        }
    }
}
