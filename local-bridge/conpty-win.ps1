param(
  [int]$Cols = 120,
  [int]$Rows = 36,
  [Parameter(Mandatory = $true)][string]$Command,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$CommandArgs
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class AplConPty {
    public const uint EXTENDED_STARTUPINFO_PRESENT = 0x00080000;
    public const uint STARTF_USESTDHANDLES = 0x00000100;
    public static readonly IntPtr PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE = (IntPtr)0x00020016;

    [StructLayout(LayoutKind.Sequential)]
    public struct COORD {
        public short X;
        public short Y;
        public COORD(short x, short y) { X = x; Y = y; }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SECURITY_ATTRIBUTES {
        public int nLength;
        public IntPtr lpSecurityDescriptor;
        public bool bInheritHandle;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
        public int cb;
        public string lpReserved;
        public string lpDesktop;
        public string lpTitle;
        public int dwX;
        public int dwY;
        public int dwXSize;
        public int dwYSize;
        public int dwXCountChars;
        public int dwYCountChars;
        public int dwFillAttribute;
        public int dwFlags;
        public short wShowWindow;
        public short cbReserved2;
        public IntPtr lpReserved2;
        public IntPtr hStdInput;
        public IntPtr hStdOutput;
        public IntPtr hStdError;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct STARTUPINFOEX {
        public STARTUPINFO StartupInfo;
        public IntPtr lpAttributeList;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
        public IntPtr hProcess;
        public IntPtr hThread;
        public int dwProcessId;
        public int dwThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CreatePipe(out SafeFileHandle hReadPipe, out SafeFileHandle hWritePipe, ref SECURITY_ATTRIBUTES lpPipeAttributes, int nSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern int CreatePseudoConsole(COORD size, SafeFileHandle hInput, SafeFileHandle hOutput, uint dwFlags, out IntPtr phPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern int ResizePseudoConsole(IntPtr hPC, COORD size);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern void ClosePseudoConsole(IntPtr hPC);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool InitializeProcThreadAttributeList(IntPtr lpAttributeList, int dwAttributeCount, int dwFlags, ref IntPtr lpSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool UpdateProcThreadAttribute(IntPtr lpAttributeList, uint dwFlags, IntPtr Attribute, IntPtr lpValue, IntPtr cbSize, IntPtr lpPreviousValue, IntPtr lpReturnSize);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool DeleteProcThreadAttributeList(IntPtr lpAttributeList);

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool CreateProcessW(
        string lpApplicationName,
        StringBuilder lpCommandLine,
        IntPtr lpProcessAttributes,
        IntPtr lpThreadAttributes,
        bool bInheritHandles,
        uint dwCreationFlags,
        IntPtr lpEnvironment,
        string lpCurrentDirectory,
        ref STARTUPINFOEX lpStartupInfo,
        out PROCESS_INFORMATION lpProcessInformation
    );

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool GetExitCodeProcess(IntPtr hProcess, out uint lpExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool TerminateProcess(IntPtr hProcess, uint uExitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);
}
"@

function Quote-WinArg([string]$Arg) {
  if ($Arg -eq "") { return '""' }
  if ($Arg -notmatch '[\s"]') { return $Arg }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $bsCount = 0
  foreach ($ch in $Arg.ToCharArray()) {
    if ($ch -eq '\') {
      $bsCount++
    } elseif ($ch -eq '"') {
      if ($bsCount -gt 0) { [void]$sb.Append('\', $bsCount * 2) }
      $bsCount = 0
      [void]$sb.Append('\"')
    } else {
      if ($bsCount -gt 0) { [void]$sb.Append('\', $bsCount) }
      $bsCount = 0
      [void]$sb.Append($ch)
    }
  }
  if ($bsCount -gt 0) { [void]$sb.Append('\', $bsCount * 2) }
  [void]$sb.Append('"')
  return $sb.ToString()
}

$allArgs = @($Command)
if ($CommandArgs) { $allArgs += $CommandArgs }
$cmdLine = ($allArgs | ForEach-Object { Quote-WinArg $_ }) -join ' '

$sa = New-Object AplConPty+SECURITY_ATTRIBUTES
$sa.nLength = [System.Runtime.InteropServices.Marshal]::SizeOf($sa)
$sa.bInheritHandle = $true

$inRead = $null; $inWrite = $null
$outRead = $null; $outWrite = $null
if (-not [AplConPty]::CreatePipe([ref]$inRead, [ref]$inWrite, [ref]$sa, 0)) {
  throw (New-Object System.ComponentModel.Win32Exception([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))
}
if (-not [AplConPty]::CreatePipe([ref]$outRead, [ref]$outWrite, [ref]$sa, 0)) {
  throw (New-Object System.ComponentModel.Win32Exception([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))
}

$hPC = [IntPtr]::Zero
$hr = [AplConPty]::CreatePseudoConsole((New-Object AplConPty+COORD ([int16]$Cols, [int16]$Rows)), $inRead, $outWrite, 0, [ref]$hPC)
if ($hr -ne 0) {
  throw (New-Object System.ComponentModel.Win32Exception($hr))
}

$inRead.Dispose()
$outWrite.Dispose()

$lpSize = [IntPtr]::Zero
[void][AplConPty]::InitializeProcThreadAttributeList([IntPtr]::Zero, 1, 0, [ref]$lpSize)
$attrList = [System.Runtime.InteropServices.Marshal]::AllocHGlobal($lpSize)
if (-not [AplConPty]::InitializeProcThreadAttributeList($attrList, 1, 0, [ref]$lpSize)) {
  throw (New-Object System.ComponentModel.Win32Exception([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))
}
if (-not [AplConPty]::UpdateProcThreadAttribute($attrList, 0, [AplConPty]::PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, $hPC, [IntPtr][IntPtr]::Size, [IntPtr]::Zero, [IntPtr]::Zero)) {
  throw (New-Object System.ComponentModel.Win32Exception([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))
}

$si = New-Object AplConPty+STARTUPINFOEX
$si.StartupInfo.cb = [System.Runtime.InteropServices.Marshal]::SizeOf($si)
$si.lpAttributeList = $attrList

$pi = New-Object AplConPty+PROCESS_INFORMATION
$sbCmd = New-Object System.Text.StringBuilder($cmdLine)
$ok = [AplConPty]::CreateProcessW(
  $null,
  $sbCmd,
  [IntPtr]::Zero,
  [IntPtr]::Zero,
  $false,
  [AplConPty]::EXTENDED_STARTUPINFO_PRESENT,
  [IntPtr]::Zero,
  (Get-Location).Path,
  [ref]$si,
  [ref]$pi
)
if (-not $ok) {
  throw (New-Object System.ComponentModel.Win32Exception([System.Runtime.InteropServices.Marshal]::GetLastWin32Error()))
}

$ptyWriteStream = New-Object System.IO.FileStream($inWrite, [System.IO.FileAccess]::Write)
$ptyReadStream = New-Object System.IO.FileStream($outRead, [System.IO.FileAccess]::Read)
$stdoutStream = [Console]::OpenStandardOutput()

$readerJob = [System.Threading.Tasks.Task]::Run([Action]{
  $buf = New-Object byte[] 8192
  while ($true) {
    $read = $ptyReadStream.Read($buf, 0, $buf.Length)
    if ($read -le 0) { break }
    $stdoutStream.Write($buf, 0, $read)
    $stdoutStream.Flush()
  }
})

$stdinReader = [Console]::In
$stdinJob = [System.Threading.Tasks.Task]::Run([Action]{
  while ($true) {
    $line = $stdinReader.ReadLine()
    if ($null -eq $line) { break }
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0) { continue }
    try {
      $msg = $trimmed | ConvertFrom-Json
      if ($msg.type -eq 'input' -and $msg.b64) {
        $bytes = [Convert]::FromBase64String([string]$msg.b64)
        if ($bytes.Length -gt 0) {
          $ptyWriteStream.Write($bytes, 0, $bytes.Length)
          $ptyWriteStream.Flush()
        }
      } elseif ($msg.type -eq 'resize') {
        $c = [int16]([Math]::Max(20, [Math]::Min(500, [int]$msg.cols)))
        $r = [int16]([Math]::Max(5, [Math]::Min(200, [int]$msg.rows)))
        [void][AplConPty]::ResizePseudoConsole($hPC, (New-Object AplConPty+COORD ($c, $r)))
      } elseif ($msg.type -eq 'terminate') {
        [void][AplConPty]::TerminateProcess($pi.hProcess, 1)
        break
      }
    } catch {
      # Ignore malformed control frame
    }
  }
})

[void][AplConPty]::WaitForSingleObject($pi.hProcess, 0xFFFFFFFF)
[uint32]$exitCode = 0
[void][AplConPty]::GetExitCodeProcess($pi.hProcess, [ref]$exitCode)

[AplConPty]::ClosePseudoConsole($hPC)
try { $readerJob.Wait(1000) | Out-Null } catch {}
try { $ptyWriteStream.Dispose() } catch {}
[AplConPty]::DeleteProcThreadAttributeList($attrList)
[System.Runtime.InteropServices.Marshal]::FreeHGlobal($attrList)
[void][AplConPty]::CloseHandle($pi.hThread)
[void][AplConPty]::CloseHandle($pi.hProcess)
exit [int]$exitCode
