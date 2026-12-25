const code = 'foo(bar, "baz qux") {\n  let x = [1, 22, 333];\n\n  return x.map(y => y+1);\n}';
const prose = "The quick brown fox. It jumps! Over the lazy dog?\nSecond line here.\n\nNew para starts\nand ends here.";
const uni = "café naïve\nüber straße\nx";
const G = (text, pos, list) => list.map((keys) => ({ text, pos, keys }));
export const cases = [
  // Motions
  ...G(prose, 5, ["w","3w","W","e","2e","E","b","2b","B","ge","gE","0","^","$","g_","j","2j","3jk","G","gg","2G","fo","2fo","Fh","to","Tq","fo;","fo;,","fz","}","{","2}","l","h","99l","99h","$h","$j","$jj","$jjj","j$k","f.","tz","wbwb","5G","99G","99j","99k"]),
  ...G(prose, 60, ["w","5w","b","9b","e","9e","}","{","gg","G","k","kk","$k","ge","4ge","fz","0","^","Fz"]),
  ...G(code, 3, ["%","f(%","%%","j%","jf[%","w","5w","W","4W","e","5e","jw","j^","j_","j0w","G%","2_"]),
  ...G(code, 24, ["w","b","e","$","^","0","f;","t;","dw","dt;","d$","d0","d^","D"]),
  // Operators and motions
  ...G(prose, 4, ["dw","d2w","2dw","de","db","d$","d0","dd","2dd","3dd","9dd","dj","dk","dG","dgg","dfo","dto","dFe","dTh","d}","D","x","3x","X","2X","dW","dE","dB","dge","d3l","dh","dl"]),
  ...G(prose, 55, ["dw","dd","dk","dgg","dG","d}","d{","yyp","yyP","ddp","ddP","yyjp","2yyp"]),
  ...G(prose, 4, ["cwfoo<Esc>","c2wfoo<Esc>","cefoo<Esc>","ccfoo<Esc>","Cfoo<Esc>","Sfoo<Esc>","sfoo<Esc>","3sfoo<Esc>","c$foo<Esc>","cbfoo<Esc>","ctofoo<Esc>","cWfoo<Esc>","cGfoo<Esc>","cjfoo<Esc>"]),
  ...G("a b  c", 1, ["cwX<Esc>","dw","de","daw","diw","caw_<Esc>"]),
  ...G("foo\nbar\nbaz", 4, ["dw","dd","ddp","ddP","ddu","cwx<Esc>","J","JJ","dj","dk","yyp","yyP","yy2p","xp","ddjp","D","Dp","o<Esc>","ofoo<Esc>","Ofoo<Esc>","O<Esc>","Afoo<Esc>","Ifoo<Esc>","afoo<Esc>","ifoo<Esc>","3ix<Esc>","3Ax<Esc>","2ox<Esc>"]),
  // Text objects
  ...G(code, 11, ['di"','da"','ci"new<Esc>','yi"P',"diw","daw","diW","daW","di(","da(","dib","dab","ci(z<Esc>","vi(d","va(d",'vi"d',"viwd","vawd","viWd"]),
  ...G(code, 33, ["di[","da[","di]","di{","da{","diB","daB","ci[9<Esc>","diw","daw","dip","dap"]),
  ...G(prose, 8, ["dip","dap","dis","das","yipP","cipx<Esc>","diw","daw","2daw","d2aw","ciwfoo<Esc>","yiwP","yiwp","vipd","vapd"]),
  ...G("<div><b>hi there</b></div>", 9, ["dit","dat","citx<Esc>","di<","da<","di>","yitP"]),
  ...G("it's 'a b' and `c d`", 7, ["di'","da'","f`di`","f`da`"]),
  ...G('say "one" and "two"', 0, ['di"','ci"x<Esc>','f"di"']),
  ...G("((a) (b))", 4, ["di(","da(","%"]), ...G("f(a, (b), c)", 2, ["di(", "2di("]),
  // Visual
  ...G(prose, 4, ["vd","vld","ved","vwd","v$d","vjd","Vd","Vjd","VGd","vwcfoo<Esc>","vey$p","veyP","VyP","Vyjp","vwu","vwU","vw~","vbd","vhd","v0d","vjkd","vlohd","vfod","v3ld","v}d","vGd","vggd","Vggd","vex","ves!<Esc>","viw<Esc>","ve<Esc>","vb<Esc>","veoh<Esc>","Vj<Esc>","VJ","vjJ","verX","VrX","yiwwviwp","yiwwviwpwviwp"]),
  // Repeat, undo, redo, registers, misc
  ...G(prose, 4, ["dw.","dw..","dwu","dwwdwuu","dwu<C-r>","x.","x3.","3x.","ddu","dd.","cwfoo<Esc>w.","Afoo<Esc>j.","ofoo<Esc>.","ifoo<Esc>.","ciwfoo<Esc>w.","rx","3rx","99rx","rxw.","~","3~","~~","J","3J","gJ","xp","xP","ylp","yl3p","ywP","yw$p","gUiw","guiw","g~iw","gUU","guu","g~~","gUw","gU$",'"ayiww"ayiw"aP','yww"_dwP',"yiww\"_diwP","D.","Du","dwp","ddkP","mawd`a","majd'a","majj`a","rx.","iab<BS>c<Esc>","iab cd<C-w>x<Esc>","axu<Esc>u","qadwq@a","qaxq2@a","*","#","wbdwP","dwjP","ddGp","yyGp","gvd","Rxyz<Esc>","Rx<Esc>","y$P","y0P","ybP","yjP","yGP","yggP"]),
  ...G("n = 41 and 7\nx-9", 0, ["<C-a>","<C-x>","5<C-a>","50<C-x>","w<C-a>","$<C-a>","j<C-a>","j<C-x>"]),
  // Boundaries and whitespace
  ...G("", 0, ["x","dd","dw","ifoo<Esc>","ofoo<Esc>","D","w","b","e","$","yyp","J","ciwx<Esc>","~","G","diw","vd","Vd"]),
  ...G("one", 0, ["dd","ddp","ddifoo<Esc>","dw","x","xxx","xxxx","xxxu","w","e","b","dG","cwtwo<Esc>","wdw","$x","$xx","yyp","J","dj","dk","A.<Esc>","ddP","ddu"]),
  ...G("a\n\n\nb\n", 1, ["dd","x","J","dw","w","b","e","}","{","dip","dap","o<Esc>","yyp","dj","D","ifoo<Esc>"]),
  ...G("a\n\n\nb\n", 0, ["w","ww","wwb","e","ee","dw","d2w","de","G","Gk","Gdd","jdd","}","j$","l","J","JJ","jJ","3J"]),
  ...G("  indented\n\ttab\nend  ", 4, ["dd","0","^","I_<Esc>","cc_<Esc>","S_<Esc>","j^","jI_<Esc>","J","jJ","d^","d0","G$","Gg_","Go<Esc>","k","jdd","ddk"]),
  ...G("a,b.c;d-e_f", 0, ["w","2w","3w","W","e","2e","dw","dW","9w","$b","$2b","df;","dt;","df;."]),
  ...G("foo  bar   baz", 3, ["w","b","e","dw","diw","daw","cwX<Esc>","x","ciwX<Esc>"]),
  ...G(uni, 3, ["x","dw","w","j","rz","~","gUiw","diw","jx","$x","ylp","dd","ddp","G","daw"]),
  ...G("aXbXcXd", 0, ["fX;","2fX","dfX","d2fX","dtX","tX;","$FX","$TX","$dFX","$dTX","fX;,","dfX;","fXd;","cfXz<Esc>","fXr_;."]),
  ...G("long line one\ns\nlong line three", 9, ["jj","jjx","jk","$jj","$jjx","dj","djp","vjjd","2dd","yyjjp"]),
];
