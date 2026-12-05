# 자격길잡이 4주차 트래픽 발생 및 응답 기록 스크립트
# 사용법 (PowerShell):  powershell -ExecutionPolicy Bypass -File .\tools\traffic_test.ps1
# 결과: 같은 폴더에 traffic_result_날짜시간.csv 생성 (엑셀로 열림)

param(
  [int]$Rounds = 2,          # 질문 목록을 몇 바퀴 돌릴지
  [int]$DelayMs = 500        # 요청 사이 간격(ms)
)

$ApiUrl = "https://9s620vqzs8.execute-api.ap-northeast-2.amazonaws.com/default/ask"

# 분류: normal = 문서에 근거가 있는 질문, variant = 줄임말·띄어쓰기 등 표현을 바꾼 질문,
#       refuse = 문서에 없어 답변 불가가 나와야 하는 질문, invalid = 잘못된 요청(400 기대)
$Questions = @(
  @{ cat = "normal";  q = "정보처리기사 필기 과목이 뭐야?" },
  @{ cat = "normal";  q = "정보처리기사 필기시험 문제 수와 시험시간은?" },
  @{ cat = "normal";  q = "전기산업기사 필기 과목 알려줘" },
  @{ cat = "normal";  q = "전기산업기사 실기 시험 방식은?" },
  @{ cat = "normal";  q = "컴퓨터그래픽기능사 필기 시험시간은?" },
  @{ cat = "normal";  q = "컴퓨터그래픽기능사 실기 과목명은?" },
  @{ cat = "normal";  q = "2027년 기사 1회 필기시험은 언제야?" },
  @{ cat = "normal";  q = "2027년 기사 2회 실기 원서접수 기간 알려줘" },
  @{ cat = "normal";  q = "2027년 기능사 3회 필기 합격자 발표일은?" },
  @{ cat = "normal";  q = "2027년 기사 3회 최종 합격자 발표일은?" },
  @{ cat = "normal";  q = "기술사 제142회 필기시험 날짜는?" },
  @{ cat = "normal";  q = "대학교 졸업예정자도 기사 시험 볼 수 있어?" },
  @{ cat = "normal";  q = "산업기사 자격을 딴 뒤 기사에 응시하려면 실무 경력이 몇 년 필요해?" },
  @{ cat = "normal";  q = "졸업예정자의 정의가 뭐야?" },
  @{ cat = "normal";  q = "필기시험 면제기간은 얼마나 돼?" },
  @{ cat = "normal";  q = "큐넷 시스템이 중단되는 기간은 언제야?" },
  @{ cat = "normal";  q = "원서접수는 몇 시부터 몇 시까지 할 수 있어?" },
  @{ cat = "variant"; q = "정처기 필기 과목" },
  @{ cat = "variant"; q = "전기산업기사 출제기준이 뭐야?" },
  @{ cat = "variant"; q = "2027 정보처리기사 시험 일정" },
  @{ cat = "variant"; q = "컴그기 실기 뭐 봐?" },
  @{ cat = "refuse";  q = "한국사능력검정시험 일정 알려줘" },
  @{ cat = "refuse";  q = "토익 시험 접수 방법 알려줘" },
  @{ cat = "refuse";  q = "정보처리기사 합격률이 몇 퍼센트야?" },
  @{ cat = "refuse";  q = "공인중개사 시험 과목은?" },
  @{ cat = "refuse";  q = "제육볶음 레시피 알려줘" },
  @{ cat = "refuse";  q = "오늘 서울 날씨 어때?" },
  @{ cat = "invalid"; q = "" },
  @{ cat = "invalid"; q = ("가" * 600) }
)

$Results = New-Object System.Collections.Generic.List[object]
$total = $Rounds * $Questions.Count
$n = 0

for ($r = 1; $r -le $Rounds; $r++) {
  foreach ($item in $Questions) {
    $n++
    $label = if ($item.q.Length -gt 30) { $item.q.Substring(0, 30) + "..." } else { $item.q }
    Write-Host ("[{0}/{1}] {2} | {3}" -f $n, $total, $item.cat, $label)

    $json  = @{ question = $item.q } | ConvertTo-Json -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $status = 200; $answer = ""; $refused = ""; $refusedBy = ""; $topScore = ""; $sources = ""; $err = ""

    try {
      $res = Invoke-RestMethod -Uri $ApiUrl -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" -TimeoutSec 60
      $answer    = $res.answer
      $refused   = $res.refused
      $refusedBy = $res.refusedBy
      $topScore  = $res.topScore
      $sources   = (($res.sources | ForEach-Object { "[$($_.no)] $($_.source) ($($_.score))" }) -join " / ")
    } catch {
      $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { -1 }
      $err = $_.ErrorDetails.Message
      if (-not $err) { $err = $_.Exception.Message }
    }
    $sw.Stop()

    $Results.Add([pscustomobject]@{
      round       = $r
      category    = $item.cat
      question    = $label
      status      = $status
      client_ms   = $sw.ElapsedMilliseconds
      refused     = $refused
      refusedBy   = $refusedBy
      topScore    = $topScore
      answer      = ($answer -replace "`r?`n", " ")
      sources     = $sources
      error       = $err
    })
    Start-Sleep -Milliseconds $DelayMs
  }
}

$out = Join-Path $PSScriptRoot ("traffic_result_{0}.csv" -f (Get-Date -Format "yyyyMMdd_HHmmss"))
$Results | Export-Csv -Path $out -NoTypeInformation -Encoding UTF8

# 간단 요약
$ok = $Results | Where-Object { $_.status -eq 200 }
$ms = $ok | Measure-Object -Property client_ms -Average -Maximum -Minimum
Write-Host ""
Write-Host ("총 요청 {0}건 | 200 응답 {1}건 | 4xx {2}건 | 5xx·실패 {3}건" -f $Results.Count, $ok.Count,
  ($Results | Where-Object { $_.status -ge 400 -and $_.status -lt 500 }).Count,
  ($Results | Where-Object { $_.status -ge 500 -or $_.status -eq -1 }).Count)
Write-Host ("응답 시간(브라우저 체감, 200만): 평균 {0:N0}ms, 최소 {1}ms, 최대 {2}ms" -f $ms.Average, $ms.Minimum, $ms.Maximum)
Write-Host ("답변 불가 처리: {0}건" -f ($ok | Where-Object { $_.refused -eq $true }).Count)
Write-Host "결과 파일: $out"
