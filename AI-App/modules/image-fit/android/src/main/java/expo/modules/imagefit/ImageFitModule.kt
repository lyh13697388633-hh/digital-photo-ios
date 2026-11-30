package expo.modules.imagefit

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.media.ExifInterface
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.math.roundToInt

class ImageFitModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ImageFit")

    AsyncFunction("fitAsync") { uri: String, width: Int, height: Int, mode: String? ->
      fit(uri, width, height, mode ?: "contain")
    }
  }

  private fun fit(uri: String, width: Int, height: Int, mode: String): Map<String, Any> {
    val path = uri.removePrefix("file://")
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    require(bounds.outWidth > 0 && bounds.outHeight > 0) { "cannot decode image" }

    val sample = maxOf(1, minOf(bounds.outWidth / width, bounds.outHeight / height))
    var src = BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw IllegalArgumentException("cannot decode image")

    val rotation = runCatching {
      when (ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_ROTATE_90 -> 90f
        ExifInterface.ORIENTATION_ROTATE_180 -> 180f
        ExifInterface.ORIENTATION_ROTATE_270 -> 270f
        else -> 0f
      }
    }.getOrDefault(0f)
    if (rotation != 0f) {
      val matrix = Matrix().apply { postRotate(rotation) }
      val rotated = Bitmap.createBitmap(src, 0, 0, src.width, src.height, matrix, true)
      if (rotated !== src) src.recycle()
      src = rotated
    }

    src = if (mode == "cover") cover(src, width, height) else contain(src, width, height)

    val out = File(appContext.reactContext!!.cacheDir, "fit_${System.currentTimeMillis()}.jpg")
    out.outputStream().use { src.compress(Bitmap.CompressFormat.JPEG, 92, it) }
    src.recycle()

    return mapOf("uri" to "file://${out.absolutePath}", "width" to width, "height" to height)
  }

  /** Center-crops to the panel aspect ratio and scales up; no letterbox pixels. */
  private fun cover(src: Bitmap, width: Int, height: Int): Bitmap {
    val targetRatio = width.toFloat() / height
    val sourceRatio = src.width.toFloat() / src.height
    val cropW = if (sourceRatio > targetRatio) {
      (src.height * targetRatio).roundToInt().coerceIn(1, src.width)
    } else {
      src.width
    }
    val cropH = if (sourceRatio > targetRatio) {
      src.height
    } else {
      (src.width / targetRatio).roundToInt().coerceIn(1, src.height)
    }
    val x = (src.width - cropW) / 2
    val y = (src.height - cropH) / 2
    val cropped = if (cropW == src.width && cropH == src.height) {
      src
    } else {
      Bitmap.createBitmap(src, x, y, cropW, cropH)
    }
    val scaled = Bitmap.createScaledBitmap(cropped, width, height, true)
    if (cropped !== src) cropped.recycle()
    if (scaled !== src) src.recycle()
    return scaled
  }

  /** Keeps the whole image on a white panel-sized canvas. */
  private fun contain(src: Bitmap, width: Int, height: Int): Bitmap {
    val scale = minOf(width.toFloat() / src.width, height.toFloat() / src.height)
    val tw = (src.width * scale).toInt().coerceAtLeast(1)
    val th = (src.height * scale).toInt().coerceAtLeast(1)
    val scaled = Bitmap.createScaledBitmap(src, tw, th, true)

    val panel = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(panel)
    canvas.drawColor(Color.WHITE)
    canvas.drawBitmap(scaled, ((width - tw) / 2).toFloat(), ((height - th) / 2).toFloat(), null)
    if (scaled !== src) scaled.recycle()
    src.recycle()
    return panel
  }
}
