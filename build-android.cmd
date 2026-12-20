@echo off
setlocal
set JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-21.0.7.6-hotspot
set ANDROID_HOME=C:\Users\kokha\AppData\Local\Android\Sdk
set ANDROID_SDK_ROOT=%ANDROID_HOME%
set NDK_HOME=D:\Android\ndk\android-ndk-r26d
set ANDROID_NDK_HOME=%NDK_HOME%
set RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-gnu
set PATH=C:\Program Files\nodejs;C:\Users\kokha\Downloads\akisa\toolchain\mingw\mingw64\bin;C:\Users\kokha\.cargo\bin;%JAVA_HOME%\bin;%ANDROID_HOME%\platform-tools;%PATH%

npx tauri android build --debug --target aarch64 --apk --ci
endlocal
