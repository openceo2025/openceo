import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";
import { directory, generationName } from "./dot-relay.ts";

export interface FixedRelay {
  folder: string;
  fingerprint: string;
  generation: number;
  pid: number;
  paused: boolean;
}
export type VerifyPrivate = (
  folder: string,
  previousPid: number,
) => Promise<string>;
function requireSafe(ok: boolean): asserts ok {
  if (!ok) throw new Error("専用の場所を安全に確認できません。");
}
// Fixed script. No user paths, company information or key material in argv.
// Read access only. No changes to Windows ACLs, sharing or execution policy.
const inspect = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
try {
 $dir=$env:OPENCEO_CHECK_DOT
 $base=[Environment]::GetFolderPath('LocalApplicationData')
 if(!$base -or [IO.Path]::GetDirectoryName($dir) -ne $base){throw 'location'}
 $volume=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($dir))
 if($volume.DriveType -ne 'Fixed' -or $volume.DriveFormat -ne 'NTFS'){throw 'volume'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 if(!$sid){throw 'user'}
 $cursor=$dir
 while($cursor){
   if(([IO.File]::GetAttributes($cursor) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'link'}
   $cursor=[IO.Path]::GetDirectoryName($cursor)
 }
 $shares=@(Get-CimInstance -ClassName Win32_Share -ErrorAction Stop)
 if(!$shares.Count){throw 'shares'}
 foreach($share in $shares){
   if(([uint64]$share.Type -band 65535) -ne 0){continue}
   if(!$share.Path){throw 'share'}
   $path=[IO.Path]::GetFullPath($share.Path).TrimEnd('\')+'\'
   if($share.Type -eq 2147483648 -and $share.Name -match '^[A-Z]\$$' -and $path -eq [IO.Path]::GetPathRoot($path)){continue}
   if(($dir+'\').StartsWith($path,[StringComparison]::OrdinalIgnoreCase) -or $path.StartsWith(($dir+'\'),[StringComparison]::OrdinalIgnoreCase)){throw 'shared'}
 }
 function Assert-PrivateDotItem([string]$item){
   if(([IO.File]::GetAttributes($item) -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'link'}
   $acl=Get-Acl -LiteralPath $item
   if($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid){throw 'owner'}
   $rules=$acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
   $self=$false
   $inherit=$false
   foreach($rule in $rules){
     $principal=$rule.IdentityReference.Value
     if($rule.AccessControlType -ne 'Allow' -or $principal -notin @($sid,'S-1-5-18','S-1-5-32-544')){throw 'access'}
     if($principal -eq $sid -and ($rule.InheritanceFlags -band [Security.AccessControl.InheritanceFlags]::ObjectInherit)){$inherit=$true}
     if($principal -eq $sid -and ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -eq [Security.AccessControl.FileSystemRights]::FullControl -and !($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly)){$self=$true}
   }
   if(!$self -or ($item -eq $dir -and !$inherit)){throw 'rights'}
 }
 Assert-PrivateDotItem $dir
 foreach($entry in [IO.Directory]::EnumerateFileSystemEntries($dir)){
   if([IO.Path]::GetFileName($entry) -notmatch '^openceo-dot\.[0-9]{8}\.local$'){throw 'entry'}
   Assert-PrivateDotItem $entry
 }
 $prior=[int]$env:OPENCEO_CHECK_PRIOR
 if($prior -gt 0){
   try{[void][Diagnostics.Process]::GetProcessById($prior);throw 'busy'}catch [ArgumentException]{}
 }
 [Console]::Out.Write($sid)
}catch{exit 1}
`;
export const verifyWindows: VerifyPrivate = async (folder, pid) => {
  const windows = process.env["SystemRoot"],
    local = process.env["LOCALAPPDATA"];
  requireSafe(
    process.platform === "win32" &&
      Boolean(windows && local) &&
      relative(local!, dirname(folder)) === "" &&
      /^[A-Za-z]:\\[^:]+$/u.test(folder),
  );
  const { stdout } = await promisify(execFile)(
    join(windows!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", inspect],
    {
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 2048,
      env: {
        ...process.env,
        OPENCEO_CHECK_DOT: folder,
        OPENCEO_CHECK_PRIOR: String(pid),
      },
    },
  );
  requireSafe(/^S-1-[0-9-]+$/u.test(stdout));
  return stdout;
};
export async function inspectFixed(
  folder: string,
  root: string,
  seat: string,
  generation: number,
  pid: number,
  verify: VerifyPrivate,
  previous?: string,
) {
  requireSafe(
    Number.isSafeInteger(generation) &&
      generation >= 0 &&
      generation < 100000000 &&
      Number.isSafeInteger(pid) &&
      pid >= 0,
  );
  const user = await verify(folder, pid);
  requireSafe(Boolean(user));
  const dir = await directory(folder);
  const hash = createHash("sha256");
  hash.update(
    JSON.stringify([user, root, await directory(root), seat, folder, dir]),
  );
  const names = (await readdir(folder)).sort();
  requireSafe(names.length === generation);
  for (const [index, name] of names.entries()) {
    requireSafe(name === generationName(index + 1));
    if (previous && index === generation - 1)
      requireSafe(hash.copy().digest("hex") === previous);
    const path = join(folder, name);
    const stat = await lstat(path, { bigint: true });
    requireSafe(
      stat.isFile() && stat.nlink === 1n && stat.size > 0n && stat.size < 256n,
    );
    hash.update(
      [name, stat.dev, stat.ino, stat.birthtimeNs, stat.mtimeNs].join("/"),
    );
    hash.update(await readFile(path));
  }
  return hash.digest("hex");
}
