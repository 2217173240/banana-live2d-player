const labels = {
  'zh-CN': {
    ParamHeadRibbon1: '头饰飘带中段',
    ParamHeadRibbon2: '头饰飘带末端',
    ParamHeadPendant: '头饰垂坠',
  },
  'zh-TW': {
    ParamHeadRibbon1: '頭飾飄帶中段',
    ParamHeadRibbon2: '頭飾飄帶末端',
    ParamHeadPendant: '頭飾吊墜',
  },
  en: {
    ParamHeadRibbon1: 'Head Ribbon Bend',
    ParamHeadRibbon2: 'Head Ribbon Ends',
    ParamHeadPendant: 'Head Pendant',
  },
  ja: {
    ParamHeadRibbon1: '髪飾りのリボン中央',
    ParamHeadRibbon2: '髪飾りのリボン先端',
    ParamHeadPendant: '髪飾りのチャーム',
  },
  ko: {
    ParamHeadRibbon1: '머리 리본 중간',
    ParamHeadRibbon2: '머리 리본 끝',
    ParamHeadPendant: '머리 장식 펜던트',
  },
};

export function extraLabels(locale: keyof typeof labels) {
  return labels[locale];
}
