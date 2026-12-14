import Cocoa
import UserNotifications

// Launched by the local scheduler. macOS also relaunches the bundle on a click.
final class Agent: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    let center = UNUserNotificationCenter.current()
    func finish(_ value: String) {
        DispatchQueue.main.async {
            print(value)
            fflush(stdout)
            NSApp.terminate(nil)
        }
    }
    func applicationWillFinishLaunching(_ notification: Notification) {
        center.delegate = self
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = CommandLine.arguments
        guard args.count >= 2, ["request", "status", "send"].contains(args[1]) else {
            DispatchQueue.main.asyncAfter(deadline: .now()+3) { NSApp.terminate(nil) }
            return
        }
        if args[1] == "request" {
            center.requestAuthorization(options: [.alert, .sound]) { _, error in
                if error != nil { self.finish("error") }
                else { self.check(args) }
            }
        } else { check(args) }
    }
    func check(_ args: [String]) {
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .denied: self.finish("denied")
            case .notDetermined: self.finish("unknown")
            case .authorized, .provisional:
                if args[1] != "send" || args.count != 5 {
                    self.finish(settings.alertSetting == .enabled ? "allowed" : "silent")
                    return
                }
                let note = UNMutableNotificationContent()
                note.title = args[3]
                note.body = args[4]
                note.sound = .default
                let request = UNNotificationRequest(identifier: args[2], content: note, trigger: nil)
                self.center.add(request) { error in self.finish(error == nil ? "sent" : "error") }
            default: self.finish("error")
            }
        }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner,.list,.sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        DispatchQueue.main.async {
            NSWorkspace.shared.open(URL(string:"http://127.0.0.1:4397/#inbox")!)
            done()
            NSApp.terminate(nil)
        }
    }
}
let app = NSApplication.shared
let delegate = Agent()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
