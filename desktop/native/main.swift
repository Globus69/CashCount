import AppKit

let application = NSApplication.shared
application.setActivationPolicy(.regular)
let host = BudgetHost()
application.delegate = host
application.run()
