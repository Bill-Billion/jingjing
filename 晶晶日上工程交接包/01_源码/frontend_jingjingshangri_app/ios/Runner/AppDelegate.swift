import Flutter
import ImageIO
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private var portraitJpeg: FlutterMethodChannel?
  private var nativeIdentity: FlutterMethodChannel?
  private var captureInProgress = false
  private let portraitQueue = DispatchQueue(label: "jingjingshangri.portrait_jpeg")

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    guard let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "PortraitJpeg") else { return }
    let channel = FlutterMethodChannel(name: "jingjingshangri/portrait_jpeg", binaryMessenger: registrar.messenger())
    channel.setMethodCallHandler { [portraitQueue] call, result in
      guard call.method == "encode" else { result(FlutterMethodNotImplemented); return }
      guard let arguments = call.arguments as? [String: Any],
            let input = arguments["bytes"] as? FlutterStandardTypedData,
            !input.data.isEmpty, input.data.count <= 20 * 1024 * 1024 else {
        result(FlutterError(code: "PORTRAIT_SOURCE_SIZE", message: nil, details: nil))
        return
      }
      let media = arguments["media"] as? String
      portraitQueue.async {
        let answer = Self.encodePortrait(input.data, media: media)
        DispatchQueue.main.async { result(answer) }
      }
    }
    portraitJpeg = channel
    let identity = FlutterMethodChannel(name: "jingjingshangri/native_identity", binaryMessenger: registrar.messenger())
    identity.setMethodCallHandler { [weak self] call, result in
      guard let self else { result(FlutterMethodNotImplemented); return }
      if call.method == "available" { result(JXNativeIdentityAvailable()); return }
      guard call.method == "capture" else { result(FlutterMethodNotImplemented); return }
      guard JXNativeIdentityAvailable(), !self.captureInProgress,
            let input = call.arguments as? [String: String],
            let access = input["access_key"], let secret = input["secret_key"],
            let sts = input["session_token"], let token = input["token"],
            let config = input["client_config"],
            [access, secret, sts, token].allSatisfy({ !$0.isEmpty }) else {
        result(FlutterError(code: "NATIVE_IDENTITY_NOT_AVAILABLE", message: nil, details: nil))
        return
      }
      self.captureInProgress = true
      JXNativeIdentityStart(access, secret, sts, token, config) { [weak self] completed in
        self?.captureInProgress = false
        result(completed)
      }
    }
    nativeIdentity = identity
  }
  private static func encodePortrait(_ data: Data, media: String?) -> Any {
    func failure(_ code: String) -> FlutterError {
      FlutterError(code: code, message: nil, details: nil)
    }
    let decodeError = media == "image/heic" ? "PORTRAIT_HEIC_UNAVAILABLE" : "PORTRAIT_DECODE_FAILED"
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithData(data as CFData, options),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
          let width = properties[kCGImagePropertyPixelWidth] as? Int,
          let height = properties[kCGImagePropertyPixelHeight] as? Int else {
      return failure(decodeError)
    }
    guard (1...16384).contains(width), (1...16384).contains(height), width * height <= 64_000_000 else {
      return failure("PORTRAIT_SOURCE_DIMENSIONS")
    }
    let thumbnailOptions = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: min(3072, max(width, height)),
    ] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions) else {
      return failure(decodeError)
    }
    let size = CGSize(width: image.width, height: image.height)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    let flat = renderer.image { context in
      let frame = CGRect(origin: .zero, size: size)
      context.cgContext.setFillColor(UIColor.white.cgColor)
      context.cgContext.fill(frame)
      UIImage(cgImage: image).draw(in: frame)
    }
    for quality in [CGFloat(0.92), 0.82, 0.70, 0.55] {
      if let jpeg = flat.jpegData(compressionQuality: quality),
         !jpeg.isEmpty, jpeg.count <= 8 * 1024 * 1024 {
        return FlutterStandardTypedData(bytes: jpeg)
      }
    }
    return failure("PORTRAIT_JPEG_OUTPUT")
  }
}
