import ExpoModulesCore
import UIKit

/// Lets a send that was started as the app was left finish (about 30 seconds). If iOS ends the
/// time early, the send is still saved on the phone and `undo-hold.ts` picks it up on next open.
public final class PodiumBackgroundTimeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PodiumBackgroundTime")

    // Synchronous and off the main thread's queue: `beginBackgroundTask` may be called from any
    // thread, and the time has to be asked for before JavaScript is paused.
    Function("begin") { (name: String) -> Int in
      var task = UIBackgroundTaskIdentifier.invalid
      task = UIApplication.shared.beginBackgroundTask(withName: name) {
        UIApplication.shared.endBackgroundTask(task)
      }
      return task.rawValue
    }

    Function("end") { (task: Int) in
      let identifier = UIBackgroundTaskIdentifier(rawValue: task)
      if identifier != .invalid { UIApplication.shared.endBackgroundTask(identifier) }
    }
  }
}
