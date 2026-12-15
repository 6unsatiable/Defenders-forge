(function(){var q=document.getElementById('q');if(!q)return;var cards=document.querySelectorAll('.card');var n=document.getElementById('none');
q.addEventListener('input',function(){var t=q.value.toLowerCase(),shown=0;cards.forEach(function(c){var ok=!t||(c.getAttribute('data-text')||'').indexOf(t)>=0;c.hidden=!ok;if(ok)shown++;});if(n)n.hidden=shown>0;});})();
