; APL-CC-V3 Windows NSIS Installer Hook
; Explicitly preserves user Claude Code configuration ($PROFILE\.claude),
; conversations, agents, skills, plugins, MCP configs, and credentials on uninstall.

!macro customUnInstall
  DetailPrint "Preserving user data and $PROFILE\.claude configuration."
!macroend
