// O-note 설정 파일
// SUPABASE_URL / SUPABASE_ANON_KEY 는 공개용(publishable) 값입니다. 데이터 보호는 DB의 RLS 정책이 담당합니다.
// 절대 service_role / secret 키를 여기에 넣지 마세요!
export const CONFIG = {
  SUPABASE_URL: 'https://nmegwwawnahbngbfpmtj.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_cD4CzxobjRWY1g2kBSjZXw_AOGZAJrg',
  // GitHub 계정으로 로그인 버튼 표시 (Supabase에서 GitHub provider를 켠 뒤 true로 변경)
  ENABLE_GITHUB_LOGIN: false,
  // 개인정보 처리방침에 표시되는 운영자 문의처
  CONTACT: 'https://x.com/only_oh_0',
  POLICY_DATE: '2026년 11월 29일',
  // 유료 TRPG 탭: 코드를 파는 곳 주소 (비워 두면 잠금 화면에서 그 버튼이 숨겨짐)
  TRPG_SHOP: [
    { name: '포스타입', url: '' },
    { name: '투비컨티뉴드', url: '' },
  ],
  // 잠금 화면에 보여줄 가격 안내 (예: '30일 이용권 2,000원'). 비우면 표시 안 함
  TRPG_PRICE: '',
};
