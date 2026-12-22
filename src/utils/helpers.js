'use strict';

function emailValido(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function formatarData(valor) {
  if (!valor) return '';
  var partes = String(valor).slice(0, 10).split('-');
  if (partes.length !== 3) return String(valor);
  return partes[2] + '/' + partes[1] + '/' + partes[0];
}

function hojeISO() {
  var d = new Date();
  var mes = String(d.getMonth() + 1).padStart(2, '0');
  var dia = String(d.getDate()).padStart(2, '0');
  return d.getFullYear() + '-' + mes + '-' + dia;
}

function prazoISO(tarefa) {
  return (tarefa && tarefa.prazo) ? String(tarefa.prazo).slice(0, 10) : '';
}

function isAtrasada(tarefa) {
  var prazo = prazoISO(tarefa);
  return !!prazo && tarefa.status !== 'concluido' && prazo < hojeISO();
}

function normalizarTexto(valor) {
  return String(valor || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function inicialUsuario(nome) {
  var texto = String(nome || '?').trim();
  return texto ? texto.charAt(0).toUpperCase() : '?';
}

function papelLabel(papel) { return papel === 'admin' ? 'Administrador' : 'Usuário'; }

function escapeHTML(valor) {
  return String(valor || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  emailValido,
  formatarData,
  hojeISO,
  prazoISO,
  isAtrasada,
  normalizarTexto,
  inicialUsuario,
  papelLabel,
  escapeHTML
};