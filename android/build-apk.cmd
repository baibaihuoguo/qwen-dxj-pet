@echo off
chcp 65001 >nul
rem 千问大小姐桌宠 安卓版 一键打包（调试签名，可直接安装到手机）
rem 需要：JDK 17、Android SDK 34、Gradle 8.7。
rem 环境变量 JAVA_HOME、ANDROID_HOME 未设置时，可在同目录新建 build-env.cmd 写入（该文件不会上传）。
cd /d %~dp0
if exist build-env.cmd call build-env.cmd
if not defined JAVA_HOME ( echo 未找到 JAVA_HOME，请先安装 JDK 17 & exit /b 1 )
if not defined ANDROID_HOME ( echo 未找到 ANDROID_HOME，请先安装 Android SDK & exit /b 1 )
if defined GRADLE_HOME set PATH=%GRADLE_HOME%\bin;%PATH%
set PATH=%JAVA_HOME%\bin;%PATH%
if not defined PET_APK_OUT set PET_APK_OUT=%~dp0输出

echo [1/3] 单元测试...
call gradle.bat test --no-daemon > build-log.txt 2>&1
if errorlevel 1 ( echo 单元测试失败，详情见 build-log.txt & exit /b 3 )

echo [2/3] 打包 APK...
call gradle.bat assembleDebug --no-daemon >> build-log.txt 2>&1
if errorlevel 1 ( echo 打包失败，详情见 build-log.txt & exit /b 4 )

echo [3/3] 输出...
if not exist "%PET_APK_OUT%" mkdir "%PET_APK_OUT%"
copy /y app\build\outputs\apk\debug\app-debug.apk "%PET_APK_OUT%\千问大小姐桌宠.apk"
echo 完成：%PET_APK_OUT%\千问大小姐桌宠.apk
