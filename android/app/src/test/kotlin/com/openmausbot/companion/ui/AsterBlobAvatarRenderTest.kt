package com.openmausbot.companion.ui

import android.content.Context
import android.graphics.Bitmap
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import java.io.File
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The companions, drawn for real at hero and row sizes: each puts its own
 * palette inside its box, with the dark visor and white eyes on top.
 * The capture lands in build/reports/aster-companions/ for a look by eye.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AsterBlobAvatarRenderTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun `every companion is drawn in its palette with a visor and eyes, large and small`() {
        Settings.Global.putFloat(
            ApplicationProvider.getApplicationContext<Context>().contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f,
        )
        // The frame clock would keep Compose busy forever: step it by hand.
        compose.mainClock.autoAdvance = false
        compose.setContent {
            Column(Modifier.background(Color(0xFF101226))) {
                Row {
                    AsterCompanions.ids.forEach { id ->
                        AsterBlobAvatar(body = id, size = 100.dp, living = true, contentDescription = "big $id")
                    }
                }
                Row {
                    AsterCompanions.ids.forEach { id ->
                        AsterBlobAvatar(body = id, size = 100.dp, color = "green", mood = AsterCompanions.Mood.HAPPY, contentDescription = "green $id")
                    }
                }
                Row {
                    AsterCompanions.ids.forEach { id ->
                        AsterBlobAvatar(body = id, size = 28.dp, animated = false, contentDescription = "small $id")
                    }
                }
            }
        }
        compose.mainClock.advanceTimeBy(1_500)

        val root = compose.activity.window.decorView
        val image = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        compose.runOnUiThread { root.draw(android.graphics.Canvas(image)) }
        File("build/reports/aster-companions").apply { mkdirs() }
            .resolve("companions.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }

        val density = image.width / 411f
        for (prefix in listOf("big", "small")) {
            AsterCompanions.ids.forEach { id ->
                val b = compose.onNodeWithContentDescription("$prefix $id").getBoundsInRoot()
                val left = (b.left.value * density).toInt()
                val right = (b.right.value * density).toInt()
                val top = (b.top.value * density).toInt()
                val bottom = (b.bottom.value * density).toInt()
                var bright = 0
                var dark = 0
                var tinted = 0
                for (x in left until right step 2) for (y in top until bottom step 2) {
                    val p = image.getPixel(x, y)
                    val r = p shr 16 and 0xFF
                    val g = p shr 8 and 0xFF
                    val bl = p and 0xFF
                    if (r > 235 && g > 235 && bl > 235) bright++
                    if (bl in 50..110 && r < 60) dark++
                    if (bl > 180 && bl > r + 20) tinted++
                }
                assertTrue(tinted > 20, "$prefix $id has no body colour ($tinted)")
                assertTrue(bright > 2, "$prefix $id has no white eyes ($bright)")
                assertTrue(dark > 2, "$prefix $id has no visor ($dark)")
            }
        }
    }
}
