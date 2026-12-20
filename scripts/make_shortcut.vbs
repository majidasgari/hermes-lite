' Create the "Hermes Lite" Start Menu shortcut for the current user.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dest = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\hermes-lite"
exe = dest & "\hermes-lite.exe"
ico = dest & "\hermes-lite.ico"
If Not fso.FileExists(ico) Then ico = exe
menu = shell.ExpandEnvironmentStrings("%APPDATA%") & "\Microsoft\Windows\Start Menu\Programs"
If Not fso.FolderExists(menu) Then fso.CreateFolder menu
Set lnk = shell.CreateShortcut(menu & "\Hermes Lite.lnk")
lnk.TargetPath = exe
lnk.WorkingDirectory = dest
lnk.IconLocation = ico & ",0"
lnk.Description = "Hermes Lite - lightweight Hermes Agent chat client"
lnk.Save
WScript.Echo "shortcut: " & menu & "\Hermes Lite.lnk"
