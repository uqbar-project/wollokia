# 01. Wollok.ia de escritorio

Status: next

## Objetivo

Que un estudiante pueda instalar Wollok.ia, abrirla con doble clic y elegir un
ejercicio desde una ventana propia. Hoy el arranque requiere usar la terminal y
abrir una URL local.

## Alcance

Explorar un launcher de escritorio. Electron es el primer candidato. La
ventana reutilizaría la interfaz actual y el launcher levantaría el backend
local. El modo web por URL sigue disponible. El modelo puede requerir Internet.

## Criterios de aceptación

- [ ] En una máquina de prueba, un estudiante puede instalar, abrir y elegir
  un ejercicio desde la ventana, sin usar la terminal ni abrir el navegador.
- [ ] Puede conversar, responder una pregunta, ver código y diffs, correr tests
  y recuperar la sesión al volver a abrir el mismo ejercicio.
- [ ] Si el proveedor remoto no está disponible, la app muestra un error claro
  y conserva el trabajo local.

Queda por decidir qué dependencias incluye el instalador, qué plataformas se
distribuyen primero y cómo resolver firma y actualizaciones.
