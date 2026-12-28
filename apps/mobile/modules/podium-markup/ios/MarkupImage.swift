import CoreText
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// One thing to paint, as `packages/client-core/src/markup.ts` describes it. All
/// numbers are in the image's own pixels.
enum MarkupShape {
  /// `width` is nil for a filled shape.
  case path(String, color: String, width: Double?)
  case text(
    String, x: Double, baseline: Double, size: Double, color: String,
    outline: String, outlineWidth: Double)
}

enum MarkupFailure: LocalizedError {
  case unreadable, notSaved, tooLarge

  var errorDescription: String? {
    switch self {
    case .unreadable: return "This image could not be read."
    case .notSaved: return "The drawing could not be saved."
    case .tooLarge: return "The image is too large to attach."
    }
  }
}

struct MarkupImage {
  private let source: CGImageSource
  /// The size as the picture is seen: a photo's stored rotation is applied.
  let width: Int
  let height: Int
  /// Already compressed with loss, and huge as a PNG.
  let photo: Bool

  init(uri: String) throws {
    guard let url = URL(string: uri), url.isFileURL,
      let source = CGImageSourceCreateWithURL(
        url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = facts[kCGImagePropertyPixelWidth] as? Int,
      let height = facts[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0
    else { throw MarkupFailure.unreadable }
    self.source = source
    // Orientations 5 to 8 lie on their side.
    let turned = (facts[kCGImagePropertyOrientation] as? Int ?? 1) > 4
    self.width = turned ? height : width
    self.height = turned ? width : height
    let type = (CGImageSourceGetType(source) as String?).flatMap { UTType($0) }
    photo = [UTType.jpeg, .heic, .heif, .rawImage].contains { type?.conforms(to: $0) ?? false }
  }

  /// A screenshot stays a PNG. A photo, or a PNG over the limit, becomes a JPEG,
  /// at a smaller size if even that is over.
  func flatten(
    _ shapes: [MarkupShape], scale: Double, font: String, maxBytes: Int
  ) throws -> (data: Data, type: String) {
    if !photo {
      let png = try autoreleasepool { try paint(shapes, scale: scale, font: font).pngData() }
      guard let png else { throw MarkupFailure.notSaved }
      if png.count <= maxBytes { return (png, "png") }
    }
    var scale = scale
    for _ in 0..<6 {
      let jpeg = try autoreleasepool {
        try paint(shapes, scale: scale, font: font, ground: .white)
          .jpegData(compressionQuality: 0.9)
      }
      guard let jpeg else { throw MarkupFailure.notSaved }
      if jpeg.count <= maxBytes { return (jpeg, "jpg") }
      scale *= 0.7
    }
    throw MarkupFailure.tooLarge
  }

  /// `ground` shows through clear areas: JPEG has no transparency, and they would turn black.
  private func paint(
    _ shapes: [MarkupShape], scale: Double, font: String, ground: UIColor? = nil
  ) throws -> UIImage {
    let size = CGSize(
      width: max(1, (Double(width) * scale).rounded()),
      height: max(1, (Double(height) * scale).rounded()))
    let picture = try decode(longest: max(size.width, size.height))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = ground != nil
    format.preferredRange = .standard
    return UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      let context = renderer.cgContext
      if let ground {
        ground.setFill()
        context.fill(CGRect(origin: .zero, size: size))
      }
      UIImage(cgImage: picture).draw(in: CGRect(origin: .zero, size: size))
      context.scaleBy(x: size.width / Double(width), y: size.height / Double(height))
      context.setLineCap(.round)
      context.setLineJoin(.round)
      for shape in shapes { Self.paint(shape, font: font, in: context) }
    }
  }

  /// Unpacked no larger than it is painted, so a 48-megapixel photo fits in memory.
  private func decode(longest: CGFloat) throws -> CGImage {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: Int(longest.rounded(.up)),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    else { throw MarkupFailure.unreadable }
    return image
  }

  private static func paint(_ shape: MarkupShape, font: String, in context: CGContext) {
    switch shape {
    case let .path(data, color, width):
      context.addPath(path(data))
      if let width {
        context.setStrokeColor(self.color(color))
        context.setLineWidth(width)
        context.strokePath()
      } else {
        context.setFillColor(self.color(color))
        context.fillPath()
      }
    case let .text(text, x, baseline, size, color, outline, outlineWidth):
      let face = UIFont(name: font, size: size) ?? .systemFont(ofSize: size, weight: .semibold)
      let line = CTLineCreateWithAttributedString(
        NSAttributedString(
          string: text,
          attributes: [
            .font: face,
            NSAttributedString.Key(kCTForegroundColorFromContextAttributeName as String): true,
          ]))
      context.saveGState()
      // Core Text counts upward; UIKit's drawing counts downward.
      context.textMatrix = .identity
      context.translateBy(x: x, y: baseline)
      context.scaleBy(x: 1, y: -1)
      context.setTextDrawingMode(.stroke)
      context.setStrokeColor(self.color(outline))
      context.setLineWidth(outlineWidth)
      context.textPosition = .zero
      CTLineDraw(line, context)
      context.setTextDrawingMode(.fill)
      context.setFillColor(self.color(color))
      context.textPosition = .zero
      CTLineDraw(line, context)
      context.restoreGState()
    }
  }

  /// Absolute M, L, Q, C and Z, every token separated by one space.
  static func path(_ data: String) -> CGPath {
    let path = CGMutablePath()
    var numbers: [Double] = []
    var command: Substring = ""
    func point(_ index: Int) -> CGPoint {
      CGPoint(x: numbers[index * 2], y: numbers[index * 2 + 1])
    }
    func finish() {
      switch (command, numbers.count) {
      case ("M", 2): path.move(to: point(0))
      case ("L", 2) where !path.isEmpty: path.addLine(to: point(0))
      case ("Q", 4) where !path.isEmpty: path.addQuadCurve(to: point(1), control: point(0))
      case ("C", 6) where !path.isEmpty:
        path.addCurve(to: point(2), control1: point(0), control2: point(1))
      case ("Z", 0) where !path.isEmpty: path.closeSubpath()
      default: break
      }
      numbers.removeAll(keepingCapacity: true)
    }
    for token in data.split(separator: " ") {
      if let number = Double(token) {
        numbers.append(number)
      } else {
        finish()
        command = token
      }
    }
    finish()
    return path
  }

  /// `#rrggbb`.
  static func color(_ hex: String) -> CGColor {
    let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
    return UIColor(
      red: CGFloat((value >> 16) & 0xff) / 255,
      green: CGFloat((value >> 8) & 0xff) / 255,
      blue: CGFloat(value & 0xff) / 255,
      alpha: 1
    ).cgColor
  }
}
