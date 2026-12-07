# Wollok.ia

Asistente de diseño para ejercicios de Wollok. El estudiante toma las decisiones;
el asistente pregunta cuando falta alguna. La app reúne conversación, enunciado,
código, cambios por turno y tests en el navegador.

## Cómo usarlo

Necesitás Node.js 22.18 o superior, pnpm, Git con nombre y correo configurados,
y OpenCode **1.19.6** en el PATH (`npm install -g opencode-ai@1.19.6`).
Wollok CLI se instala con las dependencias de la app.
Para el registro automático del turno se recomienda Python 3.9 o superior.

1. Cloná este repo y prepará otro clon para el ejercicio, por ejemplo desde el
   [template de WollokIA](https://github.com/wollok/wollokia-poc).
2. Desde el directorio de Wollok.ia ejecutá:

   ```sh
   pnpm install --frozen-lockfile
   pnpm local /ruta/al/clon-del-ejercicio
   ```

3. Abrí [Wollok.ia](http://127.0.0.1:4180/). Probá «Agregá una clase vacía en
   `solucion.wlk`. Preguntame el nombre antes de escribirla». Respondé en el
   chat y revisá el diff. Usá **Correr tests** para ver el resultado de Wollok CLI.

El launcher configura OpenCode con el [agente y la política A3 de la app](agent/README.md).
El clon aporta el enunciado, el código y los tests. No hace falta copiar un
adapter ni modificar su configuración.

Al volver a ejecutar la app con el mismo clon se recuperan la conversación,
los diffs y la última corrida de tests. En `.local-state/`, OpenCode guarda
los mensajes en `opencode.sqlite`. Wollok.ia guarda en `conversation.json`
el ID de sesión, los diffs, el resultado de tests y la referencia del turno activo.
Ontahí guarda la ejecución y su checkpoint en `tasks.sqlite`.

Para probar la reanudación, dejá una pregunta abierta y ejecutá desde otra
terminal el comando `kill -HUP` con el PID que imprime el launcher. Reinicia
Express y conserva el proceso de OpenCode. Volvé al navegador para responder
en el mismo turno. Si también se apaga OpenCode, se conserva el historial y la
pregunta pendiente puede perderse, porque OpenCode espera la respuesta en memoria.

El agente puede editar y commitear en el clon del ejercicio. La app corre en
tu máquina y usa `opencode/big-pickle` por defecto para procesar los mensajes y
el contexto del ejercicio. Para elegir otro modelo:

```sh
pnpm local --model proveedor/modelo /ruta/al/clon-del-ejercicio
```

El proveedor debe estar disponible en OpenCode. Pasá las credenciales por las
variables de entorno del proveedor. Para un endpoint personalizado podés
configurar `provider` en `opencode-config/opencode/opencode.json`, dentro del
directorio de estado de Wollok.ia correspondiente al clon (`.local-state/<id>/`
o `WOLLOKIA_STATE_DIR`). La política del agente se carga desde Wollok.ia.

Para inspeccionar las operaciones de Wollok.ia con Ontahí Devtools, arrancá
con `pnpm local --devtools /ruta/al/clon-del-ejercicio`. El botón de Ontahí
abre **Activity** con los nombres y resultados de las operaciones. En el
progreso de `Conversation.send` muestra el texto nuevo del asistente que llega
en cada actualización. Podés desactivar la captura de texto para las próximas
actualizaciones en **Settings**.

Para desarrollar la interfaz, usá `pnpm local --watch --devtools /ruta/al/clon-del-ejercicio`.
Vite actualiza React y CSS en el navegador. Express y OpenCode siguen corriendo
en la misma sesión. Para aplicar cambios del servidor usá el comando de reinicio
que imprime el launcher. Para cargar cambios del agente, volvé a iniciar el launcher completo.

`pnpm test` verifica el flujo local con OpenCode simulado y Wollok CLI real.
El ícono y la paleta provienen del
[sitio oficial de Wollok](https://github.com/uqbar-project/website-wollok-ts).

## Estructura

- `src/client` contiene la app React, los componentes de UI, el modelo de presentación y la conexión con Ontahí.
- `src/server/app.mjs` conecta Express con Ontahí. `src/server/entities` declara las operaciones.
- `src/server/conversation` coordina los turnos, el streaming y el estado local. `src/server/opencode` integra el proveedor.
- `agent` contiene el prompt, las instrucciones y el script de registro del agente.

`index.html` es la entrada de Vite. Los tests están junto al código que verifican.
