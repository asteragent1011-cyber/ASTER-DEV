// On-device dictation helper. Same NDJSON contract as ASTER Speech
// (electron/resources/speech-helper.swift), so electron/speech.mjs drives
// either one:
//   {"partial":true,"text":"…"}   interim transcript while recording
//   {"partial":false,"text":"…"}  final transcript, then exit 0
//   {"error":"…"}                 then exit 1
// Extra modes for the model itself (no microphone):
//   --status   {"installed":true|false}
//   --prepare  {"progress":0…1}… then {"ready":true}: download + compile
//
// Audio never leaves the machine: the microphone is captured here, resampled
// to 16 kHz mono and transcribed by Parakeet TDT v2 on the Neural Engine. The
// only network use is --prepare fetching the model files once.
//
// `--endpoint-ms N` ends the turn after N ms of silence following speech
// (energy-based, so it works without the Speech Recognition permission).
@preconcurrency import AVFoundation
@preconcurrency import FluidAudio
import Foundation

func emit(_ obj: [String: Any]) {
  if let data = try? JSONSerialization.data(withJSONObject: obj),
    let line = String(data: data, encoding: .utf8)
  {
    print(line)
    fflush(stdout)
  }
}

func fail(_ message: String) -> Never {
  emit(["error": message])
  exit(1)
}

func argument(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let index = args.firstIndex(of: name), index + 1 < args.count else { return nil }
  return args[index + 1]
}

let modelVersion: AsrModelVersion = .v2
guard let modelsPath = argument("--models-dir") else { fail("models-dir-missing") }
let modelsDir = URL(fileURLWithPath: modelsPath, isDirectory: true)

if CommandLine.arguments.contains("--status") {
  emit(["installed": AsrModels.modelsExist(at: modelsDir, version: modelVersion)])
  exit(0)
}

if CommandLine.arguments.contains("--prepare") {
  Task {
    do {
      // Download (checksummed by FluidAudio) and load once, which compiles
      // the CoreML models so the first dictation starts warm.
      _ = try await AsrModels.downloadAndLoad(to: modelsDir, version: modelVersion) { progress in
        emit(["progress": (progress.fractionCompleted * 1000).rounded() / 1000])
      }
      emit(["ready": true])
      exit(0)
    } catch {
      fail("model-download-failed")
    }
  }
  RunLoop.main.run()
}

let endpointMs: Int = {
  guard let raw = argument("--endpoint-ms"), let value = Int(raw) else { return 0 }
  return min(5_000, max(250, value))
}()
let stopFile = argument("--stop-file")
let finishFile = argument("--finish-file")

guard AsrModels.modelsExist(at: modelsDir, version: modelVersion) else { fail("model-missing") }

/// Everything mutable lives on this queue.
let state = DispatchQueue(label: "com.aster.dictation.state")
var samples: [Float] = []
var finished = false
var heardSpeech = false
var lastVoice = DispatchTime.now()
var noiseFloor: Float = 0
var calibrationBuffers = 0
var lastInterimCount = 0
var interimBusy = false
var lastInterimText = ""

/// Upper bound on one dictation: 10 minutes of 16 kHz audio.
let maxSamples = 16_000 * 600
/// Interim transcripts stop past this length; the final pass still covers it all.
let interimLimit = 16_000 * 45

final class Engine: @unchecked Sendable {
  let manager = AsrManager(config: .default)
  private var loadTask: Task<Void, Error>?

  func load() {
    loadTask = Task {
      let models = try await AsrModels.load(from: modelsDir, version: modelVersion)
      try await manager.loadModels(models)
    }
  }

  func ready() async throws {
    try await loadTask?.value
  }

  func transcribe(_ audio: [Float]) async throws -> String {
    try await ready()
    // Parakeet needs about a second of audio; pad short clips with silence.
    let padded = audio.count < 16_000 ? audio + [Float](repeating: 0, count: 16_000 - audio.count) : audio
    var decoder = TdtDecoderState.make(decoderLayers: modelVersion.decoderLayers)
    return try await manager.transcribe(padded, decoderState: &decoder).text
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

let engine = Engine()
engine.load()
let converter = AudioConverter()
let audio = AVAudioEngine()

// Same stop/finish marker protocol as ASTER Speech: LaunchServices launches
// this bundle, so the parent signals through files rather than kill().
func poll(_ path: String?, every ms: Int, _ handler: @escaping () -> Void) -> DispatchSourceTimer? {
  guard let path else { return nil }
  let timer = DispatchSource.makeTimerSource(queue: .global(qos: .userInitiated))
  timer.schedule(deadline: .now() + .milliseconds(ms), repeating: .milliseconds(ms))
  timer.setEventHandler { if FileManager.default.fileExists(atPath: path) { handler() } }
  timer.resume()
  return timer
}
let stopTimer = poll(stopFile, every: 100) { exit(0) }
let finishTimer = poll(finishFile, every: 50) { finish() }

func finish() {
  state.async {
    guard !finished else { return }
    finished = true
    let all = samples
    DispatchQueue.main.async {
      audio.stop()
      audio.inputNode.removeTap(onBus: 0)
    }
    Task {
      // Under a third of a second is a tap of the button, not speech.
      guard all.count >= 16_000 / 3 else {
        emit(["partial": false, "text": ""])
        exit(0)
      }
      do {
        emit(["partial": false, "text": try await engine.transcribe(all)])
        exit(0)
      } catch {
        fail("transcription-failed")
      }
    }
  }
}

/// Energy endpointing. The noise floor drops at once to any quieter buffer
/// and creeps back up slowly, so it settles on the room's level even when the
/// person starts talking the instant the mic opens. Speech is a buffer well
/// above that floor; the turn ends after `endpointMs` of quiet following
/// speech. An empty turn never ends on its own.
let debugLevels = ProcessInfo.processInfo.environment["ASTER_DICTATION_DEBUG"] == "1"
func observe(_ chunk: [Float]) {
  guard !chunk.isEmpty else { return }
  var sum: Float = 0
  for sample in chunk { sum += sample * sample }
  let rms = (sum / Float(chunk.count)).squareRoot()
  if calibrationBuffers == 0 { noiseFloor = rms }
  calibrationBuffers += 1
  noiseFloor = min(rms, noiseFloor * 1.005 + 0.00002)
  if debugLevels {
    FileHandle.standardError.write(String(format: "%.3f floor %.4f %@\n", rms, noiseFloor, rms > max(0.012, noiseFloor * 2) ? "voice" : "").data(using: .utf8)!)
  }
  if rms > max(0.012, noiseFloor * 2) {
    heardSpeech = true
    lastVoice = .now()
  }
}

let endpointTimer: DispatchSourceTimer? = {
  guard endpointMs > 0 else { return nil }
  let timer = DispatchSource.makeTimerSource(queue: state)
  timer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(50))
  timer.setEventHandler {
    guard !finished, heardSpeech else { return }
    let quietMs = (DispatchTime.now().uptimeNanoseconds - lastVoice.uptimeNanoseconds) / 1_000_000
    if quietMs >= UInt64(endpointMs) { finish() }
  }
  timer.resume()
  return timer
}()

/// Live text while the person talks: re-transcribe what has been heard so
/// far (Parakeet runs ~80 ms for a short clip), one pass at a time.
let interimTimer: DispatchSourceTimer = {
  let timer = DispatchSource.makeTimerSource(queue: state)
  timer.schedule(deadline: .now() + .milliseconds(700), repeating: .milliseconds(600))
  timer.setEventHandler {
    guard !finished, !interimBusy, heardSpeech, samples.count >= 8_000,
      samples.count <= interimLimit, samples.count - lastInterimCount >= 4_000
    else { return }
    interimBusy = true
    lastInterimCount = samples.count
    let snapshot = samples
    Task {
      let text = (try? await engine.transcribe(snapshot)) ?? ""
      state.async {
        interimBusy = false
        guard !finished, !text.isEmpty, text != lastInterimText else { return }
        lastInterimText = text
        emit(["partial": true, "text": text])
      }
    }
  }
  timer.resume()
  return timer
}()

func startRecording() {
  let input = audio.inputNode
  let format = input.outputFormat(forBus: 0)
  guard format.sampleRate > 0, format.channelCount > 0 else { fail("mic-failed") }
  input.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in
    guard let chunk = try? converter.resampleBuffer(buffer) else { return }
    state.async {
      guard !finished else { return }
      samples.append(contentsOf: chunk)
      observe(chunk)
      if samples.count >= maxSamples { finish() }
    }
  }
  do {
    audio.prepare()
    try audio.start()
  } catch {
    fail("mic-failed")
  }
}

/// `--audio-file PATH` replays a recording through the same path as the
/// microphone (endpointing, interim and final transcripts). For tests and
/// diagnosis; it never opens the microphone.
if let file = argument("--audio-file") {
  guard let recorded = try? converter.resampleAudioFile(path: file) else { fail("audio-file-unreadable") }
  DispatchQueue.global(qos: .userInitiated).async {
    // Real time, in 100 ms chunks, so endpointing behaves as it would live.
    var offset = 0
    while offset < recorded.count {
      let chunk = Array(recorded[offset..<min(offset + 1_600, recorded.count)])
      offset += chunk.count
      state.async {
        guard !finished else { return }
        samples.append(contentsOf: chunk)
        observe(chunk)
      }
      usleep(100_000)
    }
    // A file has no button: end it the way a release of push-to-talk would.
    usleep(UInt32(max(endpointMs, 300)) * 1_000 + 200_000)
    finish()
  }
} else {
switch AVCaptureDevice.authorizationStatus(for: .audio) {
case .authorized:
  DispatchQueue.main.async { startRecording() }
case .notDetermined:
  AVCaptureDevice.requestAccess(for: .audio) { granted in
    guard granted else { fail("mic-not-authorized") }
    DispatchQueue.main.async { startRecording() }
  }
default:
  fail("mic-not-authorized")
}
}

withExtendedLifetime((stopTimer, finishTimer, endpointTimer, interimTimer)) {
  RunLoop.main.run()
}
