' Starts the BTC card gallery service with no console window.
' Runs at logon (shortcut in the Startup folder) and on demand.
Set sh = CreateObject("WScript.Shell")
p = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\") - 1)
node = "C:\Program Files\nodejs\node.exe"
sh.CurrentDirectory = p
sh.Run """" & node & """ """ & p & "\src\open-gallery.mjs"" --serve-only", 0, False
