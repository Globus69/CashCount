#!/bin/zsh
set -euo pipefail
project_root="${0:A:h:h:h}"
build_root="$project_root/desktop/build"
mkdir -p "$build_root/ModuleCache"
cat > "$build_root/.gitignore" <<'IGNORE'
*
!.gitignore
IGNORE
xcrun swiftc -swift-version 5 -module-cache-path "$build_root/ModuleCache" \
  "$project_root/desktop/native/Storage.swift" \
  "$project_root/desktop/native/NativeError.swift" \
  "$project_root/desktop/native/BridgeValidation.swift" \
  "$project_root/desktop/native/LocalHTTPServer.swift" \
  "$project_root/desktop/native/Tests/main.swift" \
  -o "$build_root/native-tests"
"$build_root/native-tests"
xcrun swiftc -swift-version 5 -module-cache-path "$build_root/ModuleCache" \
  "$project_root/desktop/native/GitHubTransport.swift" \
  "$project_root/desktop/native/Tests/GitHubTransportTests.swift" \
  -o "$build_root/github-transport-tests"
"$build_root/github-transport-tests"
xcrun swiftc -swift-version 5 -module-cache-path "$build_root/ModuleCache" \
  "$project_root/desktop/native/Storage.swift" \
  "$project_root/desktop/native/NativeError.swift" \
  "$project_root/desktop/native/BridgeValidation.swift" \
  "$project_root/desktop/native/Tests/JournalStorage/main.swift" \
  -o "$build_root/journal-tests"
"$build_root/journal-tests"
