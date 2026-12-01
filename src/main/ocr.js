'use strict';

// Reconnaissance de texte (OCR) des PDF scannés avec le moteur intégré à Windows (Windows.Media.Ocr) :
// gratuit, hors ligne, dans la langue de Windows. Un seul processus PowerShell traite les pages
// une à une (chemin d'image lu sur l'entrée, lignes reconnues écrites sur la sortie).
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const END = '<<<RENBOOK-OCR-FIN>>>';
const ERROR_PREFIX = '<<<RENBOOK-OCR-ERREUR>>>';

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1'
})[0]
function Await($operation, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $null = $task.Wait(-1)
  $task.Result
}
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { [Console]::Out.WriteLine('${ERROR_PREFIX}NO_LANGUAGE'); [Console]::Out.WriteLine('${END}'); exit 3 }
[Console]::Out.WriteLine('${END}')
while ($true) {
  $imagePath = [Console]::In.ReadLine()
  if ($null -eq $imagePath -or $imagePath -eq '') { break }
  try {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imagePath)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    foreach ($line in $result.Lines) { [Console]::Out.WriteLine($line.Text) }
    $stream.Dispose()
  } catch {
    [Console]::Out.WriteLine('${ERROR_PREFIX}' + $_.Exception.Message)
  }
  [Console]::Out.WriteLine('${END}')
}
`;

class OcrEngine {
  constructor(workDir) {
    this.workDir = workDir;
    this.child = null;
    this.buffer = '';
    this.waiting = [];
    this.ready = null;
  }

  static available(platform = process.platform) {
    return platform === 'win32';
  }

  start() {
    if (this.ready) return this.ready;
    fs.mkdirSync(this.workDir, { recursive: true });
    const script = path.join(this.workDir, 'ocr.ps1');
    // Encodage UTF-8 avec BOM : Windows PowerShell 5.1 lit ainsi correctement le script.
    fs.writeFileSync(script, `﻿${SCRIPT}`, 'utf8');
    this.child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk) => this.onData(chunk));
    this.child.on('exit', () => {
      this.child = null;
      this.ready = null;
      for (const w of this.waiting.splice(0)) w.reject(new Error('ocr-exit'));
    });
    this.ready = this.nextAnswer().then((lines) => {
      if (lines.some((l) => l.startsWith(ERROR_PREFIX))) throw new Error('ocr-no-language');
    });
    return this.ready;
  }

  onData(chunk) {
    this.buffer += chunk;
    let index;
    while ((index = this.buffer.indexOf(END)) !== -1) {
      const block = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + END.length).replace(/^\r?\n/, '');
      const waiter = this.waiting.shift();
      if (waiter) waiter.resolve(block.split(/\r?\n/).filter((l) => l.trim() !== ''));
    }
  }

  nextAnswer() {
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  // Reconnaît le texte d'une image PNG ; renvoie les lignes, dans l'ordre de lecture.
  async recognize(png) {
    await this.start();
    const image = path.join(this.workDir, `page-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
    fs.writeFileSync(image, png);
    try {
      const answer = this.nextAnswer();
      this.child.stdin.write(`${image}\n`);
      const lines = await answer;
      if (lines.some((l) => l.startsWith(ERROR_PREFIX))) throw new Error('ocr-page');
      return lines;
    } finally {
      fs.rmSync(image, { force: true });
    }
  }

  stop() {
    if (this.child) {
      this.child.stdin.end('\n');
      this.child = null;
    }
    this.ready = null;
  }
}

module.exports = { OcrEngine, SCRIPT };
