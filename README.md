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
los diffs y la última corrida de tests. En `.local-state/`, Wollok.ia guarda
la sesión, los mensajes ordenados, los diffs y los resultados de tests en
`conversation.sqlite` mediante el Data Graph de Ontahí. La ejecución del turno
y su pregunta pendiente se guardan en `tasks.sqlite`. OpenCode mantiene su
transcript privado en `opencode.sqlite`.

Este cambio inicia una conversación nueva. El `conversation.json` de versiones
anteriores, su historial, sus diffs y sus preguntas pendientes quedan fuera de
la nueva sesión. Los archivos del ejercicio siguen en el clon.

Si ya usás SQLite con Ontahí alpha.32, respondé cualquier pregunta pendiente
antes de actualizar a alpha.33. El nuevo binding cambia el checkpoint del turno.

Para probar la reanudación y el diff con un turno nuevo:

1. Pedí «Agregá una clase vacía y preguntame el nombre antes de editar». Confirmá
   que la pregunta esté visible y que `solucion.wlk` todavía no haya cambiado.
2. Ejecutá `kill -HUP <PID>` con el PID que imprime el launcher. Express se reinicia
   y OpenCode sigue corriendo. Volvé al navegador y respondé la pregunta recuperada.
3. Confirmá que la pregunta, tu respuesta y el diff de `solucion.wlk` queden en ese
   mismo turno. Volvé a cargar la app y comprobá que el historial y el diff sigan visibles.
4. Pedí solo «Creá una clase nueva». Comprobá que el agente pregunte el nombre
   por su cuenta antes de editar. Respondé y verificá el diff de ese segundo turno.

Si OpenCode pierde la espera, el historial y los diffs ya guardados siguen visibles
y la app indica que el turno se interrumpió.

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

### LangGraph con DeepSeek

Para probar el motor alternativo, configurá `DEEPSEEK_API_KEY` en el entorno y
arrancá con `pnpm local --engine langgraph /ruta/al/clon-del-ejercicio`. Este
motor usa `deepseek/deepseek-flash` y guarda sus checkpoints en
`assistant-engine.sqlite`, en un directorio de estado separado para LangGraph. OpenCode
sigue siendo el motor por defecto. Si configurás `WOLLOKIA_STATE_DIR` a mano,
elegí un directorio distinto para cada motor.
Si actualizás desde el adapter anterior de LangGraph, respondé las preguntas
pendientes antes de actualizar. El nuevo motor usa un checkpoint distinto.

El agente puede listar, leer, crear y editar archivos Wollok y Markdown en el
ejercicio. Su herramienta de parche exige que el texto a reemplazar coincida
exactamente con una parte del archivo.

Para probar los dos diffs, pedí «Creá una clase vacía» y cerrá el launcher
cuando aparezca la pregunta. Volvé a iniciarlo con el mismo clon, respondé
«Pepita» y abrí el primer diff. Después pedí «Agregale a Pepita un atributo
modificable energia, inicializado en 0». El segundo diff y **Código** deben
mostrar `var energia = 0`.

### Pi

Con Node.js 22.19 o superior, podés arrancar con `pnpm local --engine pi /ruta/al/clon-del-ejercicio`.
Configurá `DEEPSEEK_API_KEY` para el modelo por defecto, `deepseek/deepseek-flash`.
Pi usa sus herramientas nativas de lectura, búsqueda y edición. La app guarda
un estado separado para este motor. Si reiniciás mientras espera una única
pregunta abierta, podés responderla y continuar el mismo turno.
