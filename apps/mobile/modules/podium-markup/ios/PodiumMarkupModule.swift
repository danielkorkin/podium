import ExpoModulesCore

struct MarkupShapeRecord: Record {
  @Field var kind: String = ""
  @Field var path: String = ""
  @Field var text: String = ""
  @Field var x: Double = 0
  @Field var baseline: Double = 0
  @Field var size: Double = 0
  @Field var width: Double = 0
  @Field var color: String = ""
  @Field var outline: String = ""
  @Field var outlineWidth: Double = 0

  var shape: MarkupShape {
    kind == "text"
      ? .text(
        text, x: x, baseline: baseline, size: size, color: color,
        outline: outline, outlineWidth: outlineWidth)
      : .path(path, color: color, width: kind == "line" ? width : nil)
  }
}

struct MarkupOptionsRecord: Record {
  /// How much of its own size the image keeps.
  @Field var scale: Double = 1
  @Field var font: String = ""
  /// The largest file that may be written, in bytes.
  @Field var maxBytes: Int = 0
}

/// The drawing editor's file work (POD-80): how large an image is, and the image
/// with its marks as a new file. The original is only ever read.
public final class PodiumMarkupModule: Module {
  private static let queue = DispatchQueue(label: "podium.markup", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("PodiumMarkup")

    AsyncFunction("inspect") { (uri: String) -> [String: Any] in
      let image = try MarkupImage(uri: uri)
      return ["width": image.width, "height": image.height, "photo": image.photo]
    }.runOnQueue(Self.queue)

    AsyncFunction("flatten") {
      (uri: String, shapes: [MarkupShapeRecord], options: MarkupOptionsRecord) -> [String: Any] in
      guard let cache = self.appContext?.config.cacheDirectory else {
        throw MarkupFailure.notSaved
      }
      let image = try MarkupImage(uri: uri)
      let file = try image.flatten(
        shapes.map(\.shape), scale: options.scale, font: options.font, maxBytes: options.maxBytes)
      let url = cache.appendingPathComponent("marked-\(UUID().uuidString).\(file.type)")
      try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
      try file.data.write(to: url, options: .atomic)
      return ["uri": url.absoluteString, "type": file.type, "size": file.data.count]
    }.runOnQueue(Self.queue)
  }
}
