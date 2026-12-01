# tilinX (iOS)

App de parches iOS para dispositivos con soporte (iOS 17.0 – 27.0), rebrandeada
a **tilinX**. Todo el branding, textos y contacto son tilinX. Sin Telegram.

## Estructura

- `ThreeOneOSFive/views`: pantallas de la app.
- `ThreeOneOSFive/helpers`: lógica de la app, archivos, limpieza, parches.
- `ThreeOneOSFive/helpers/LicenseManager.swift`: verificador de licencias (Ed25519).
- `ThreeOneOSFive/helpers/LicenseConfig.swift`: URL del servidor, número de contacto y clave pública.
- `ThreeOneOSFive/helpers/LicenseActivationView.swift`: pantalla de activación.
- `ThreeOneOSFive/Patches`: parches incluidos.
- `ThreeOneOSFive/exploit` y `ThreeOneOSFive/kexploit`: motor kernel.
- `ThreeOneOSFive.xcodeproj`: proyecto Xcode.
- `build_unsigned.sh`: genera el IPA unsigned desde macOS.

## Licencias (verificador anti-crack)

La app no acepta cualquier key. Cada licencia es un **token firmado con Ed25519**
que emite el backend (bot de Discord **tilinXruzzos**). El cliente solo tiene la
clave pública, así que un binario crackeado no puede fabricar un token válido.

1. Despliega `tilinx-license-server` (Node.js) con el token del bot y tu ID de Discord.
2. Pon tu dominio HTTPS en `helpers/LicenseConfig.swift` → `serverURL`.
3. Genera keys desde Discord con `!gen`.

Contacto: **WhatsApp 8294582660** — `https://wa.me/8294582660`.

## Build

Requiere macOS con Xcode:

```bash
./build_unsigned.sh
```

Genera `build/tilinX-unsigned.ipa`. Fírmalo con tu certificado de desarrollador.

Nota: `CFBundleIdentifier` se mantiene `com.apple.mobile.MobileHouseArrest` de forma
intencional (truco HouseArrest). No lo cambies.
