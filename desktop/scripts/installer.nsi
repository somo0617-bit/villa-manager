; ============================================================
; 빌라매니저 — Windows NSIS 설치 마법사 스크립트
;   · 대상: Windows 10/11 64비트 (x64)
;   · 설치 위치: %LOCALAPPDATA%\Programs\빌라매니저 (관리자 권한 불필요)
;   · 바탕화면·시작메뉴 바로가기 생성
;   · 프로그램 추가/제거(설정 > 앱)에 "빌라매니저 — 다가구 주택관리 솔루션" 등록 및 삭제 지원
;   빌드: electron-builder --win dir 로 dist/win-unpacked 를 만든 뒤
;         node scripts/patch-exe.mjs "dist/win-unpacked/빌라매니저.exe"
;         makensis scripts/installer.nsi
; ============================================================

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!define APP_NAME "빌라매니저"
!define APP_TITLE "빌라매니저 — 다가구 주택관리 솔루션"
!define APP_EXE "빌라매니저.exe"
!define APP_ID "kr.jiuda.villamanager"
!define APP_VERSION "1.0.0"
!define COMPANY "주식회사 지우다"
!define UNINST_EXE "Uninstall 빌라매니저.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"

Name "${APP_TITLE}"
Caption "${APP_TITLE} 설치"
OutFile "../dist/VillaManager-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor lzma
ShowInstDetails hide
ShowUninstDetails hide
BrandingText "${APP_TITLE}"

VIProductVersion "1.0.0.0"
VIAddVersionKey /LANG=1042 "ProductName" "빌라매니저"
VIAddVersionKey /LANG=1042 "FileDescription" "빌라매니저 — 다가구 주택관리 솔루션 설치 프로그램"
VIAddVersionKey /LANG=1042 "CompanyName" "주식회사 지우다"
VIAddVersionKey /LANG=1042 "LegalCopyright" "© 2026 주식회사 지우다"
VIAddVersionKey /LANG=1042 "FileVersion" "1.0.0"
VIAddVersionKey /LANG=1042 "ProductVersion" "1.0.0"

; ---------- 설치 마법사 화면 ----------
!define MUI_ICON "../build/icon.ico"
!define MUI_UNICON "../build/icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "빌라매니저 설치를 시작합니다"
!define MUI_WELCOMEPAGE_TEXT "다가구 주택관리 · 스마트 고지서 프로그램\r\n\r\n$\"빌라매니저$\"를 이 컴퓨터에 설치합니다.$\r\n$\r\n· 세입자·호실·건물 관리, 관리비 1/N 정산$\r\n· 엑셀·표 붙여넣기 자가이관, 스마트 고지서, 영수증·지로 OCR$\r\n· 최신 클라우드(빌라매니저 웹 서비스)와 실시간 연동$\r\n$\r\n[다음]을 눌러 계속해 주세요."
!define MUI_LICENSEPAGE_TEXT_TOP "아래 사용 약관을 확인하고 [동의함]을 눌러 주세요."
!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_LICENSEPAGE_CHECKBOX_TEXT "사용 약관에 동의합니다"
!define MUI_DIRECTORYPAGE_TEXT_TOP "빌라매니저를 설치할 폴더를 선택해 주세요. 기본 폴더를 권장합니다."
!define MUI_INSTFILESPAGE_COLORS "0b1f3f FFFFFF"
!define MUI_FINISHPAGE_TITLE "빌라매니저 설치가 완료되었습니다"
!define MUI_FINISHPAGE_TEXT "바탕화면과 시작 메뉴에 빌라매니저 바로가기가 만들어졌습니다.$\r\n$\r\n최신 웹 서비스와 실시간으로 연동되므로, 앞으로 기능이 추가되거나 공지가 올라오면 PC 설치판에도 바로 반영됩니다."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "지금 빌라매니저 실행하기"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "../build/license_ko.txt"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Korean"

; ---------- 설치 ----------
Function .onInit
  ; 이미 설치된 경우: 기존 폴더를 기본값으로
  ReadRegStr $0 HKCU "${UNINST_KEY}" "InstallLocation"
  StrCmp $0 "" 0 +2
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_NAME}"
FunctionEnd

Section "Install"
  SetShellVarContext current

  ; 실행 중인 빌라매니저가 있으면 종료 안내
  FindWindow $0 "" "${APP_TITLE}"
  IntCmp $0 0 notRunning
    MessageBox MB_OK|MB_ICONEXCLAMATION "빌라매니저가 실행 중입니다.$\r\n설치를 계속하려면 실행 중인 빌라매니저 창을 닫고 [확인]을 눌러 주세요."
  notRunning:

  SetOutPath "$INSTDIR"
  ; 앱 파일 전체 복사 (electron-builder --win dir 결과물)
  File /r "../dist/win-unpacked/*.*"

  WriteUninstaller "$INSTDIR\${UNINST_EXE}"

  ; 바로가기 — 시작 메뉴
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0 SW_SHOWNORMAL "" "${APP_TITLE}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME} 제거.lnk" "$INSTDIR\${UNINST_EXE}" "" "$INSTDIR\${UNINST_EXE}" 0
  ; 바로가기 — 바탕화면
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0 SW_SHOWNORMAL "" "${APP_TITLE}"

  ; 프로그램 추가/제거(설정 > 앱) 등록
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_TITLE}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${COMPANY}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\${UNINST_EXE}"'
  WriteRegStr HKCU "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\${UNINST_EXE}" /S'
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
  WriteRegStr HKCU "${UNINST_KEY}" "InstallSource" "$EXEDIR"
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

; ---------- 제거 ----------
Function un.onInit
  SetShellVarContext current
FunctionEnd

Section "Uninstall"
  SetShellVarContext current

  ; 실행 중이면 종료 요청
  ExecWait 'taskkill /F /IM "${APP_EXE}"' $0

  Delete "$DESKTOP\${APP_NAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APP_NAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"

  ; 저장된 로그인 정보·설정은 사용자가 원할 때만 삭제
  MessageBox MB_YESNO|MB_ICONQUESTION "저장된 로그인 정보와 설정(%APPDATA%\${APP_NAME})도 함께 삭제할까요?$\r\n$\r\n[아니오]를 선택하면 지금 로그인 정보가 유지되어, 다시 설치할 때 그대로 사용할 수 있습니다." IDNO keepData
    RMDir /r "$APPDATA\${APP_NAME}"
  keepData:
SectionEnd
