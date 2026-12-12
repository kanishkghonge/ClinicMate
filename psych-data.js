// Curated psychiatry lists. These rank above the general MC-database terms in suggestions.
// Anything the doctor types that is not here is learned on-device and ranks above both.
window.PSYCH = {
  complaints: [
    'Low mood', 'Sadness of mood', 'Loss of interest', 'Lack of pleasure (anhedonia)', 'Crying spells',
    'Hopelessness', 'Worthlessness', 'Excessive guilt', 'Suicidal thoughts', 'Death wishes', 'Self-harm',
    'Suicide attempt', 'Anxiety', 'Excessive worry', 'Nervousness', 'Restlessness', 'Palpitations',
    'Panic attacks', 'Fear of dying', 'Fear of going out alone', 'Social anxiety', 'Fear of public speaking',
    'Specific fear / phobia', 'Repetitive thoughts', 'Repetitive checking', 'Repetitive hand washing',
    'Intrusive thoughts', 'Need for symmetry / orderliness', 'Decreased sleep', 'Difficulty falling asleep',
    'Frequent awakenings', 'Early morning awakening', 'Excessive sleep', 'Nightmares', 'Decreased appetite',
    'Increased appetite', 'Weight loss', 'Weight gain', 'Fatigue / tiredness', 'Low energy',
    'Poor concentration', 'Forgetfulness', 'Irritability', 'Anger outbursts', 'Aggressive behaviour',
    'Violent behaviour', 'Mood swings', 'Elevated mood', 'Increased talkativeness', 'Overactivity',
    'Decreased need for sleep', 'Grandiose ideas', 'Excessive spending', 'Increased religiosity',
    'Hearing voices', 'Seeing things others cannot see', 'Suspiciousness', 'Fear of being harmed',
    'Belief of being followed', 'Belief that spouse is unfaithful', 'Muttering to self', 'Smiling to self',
    'Talking to self', 'Withdrawn behaviour', 'Reduced self-care', 'Disorganised behaviour',
    'Abnormal behaviour', 'Odd behaviour', 'Reduced speech', 'Irrelevant talk', 'Confusion',
    'Disorientation', 'Wandering', 'Memory loss', 'Getting lost in familiar places', 'Headache',
    'Body aches', 'Multiple bodily complaints', 'Weakness', 'Burning sensation in body', 'Giddiness',
    'Episodes of unresponsiveness', 'Fainting spells', 'Fits / seizures', 'Alcohol use', 'Excessive alcohol use',
    'Craving for alcohol', 'Withdrawal symptoms', 'Tremors', 'Tobacco use', 'Smoking', 'Cannabis use',
    'Opioid use', 'Sleeping pill dependence', 'Mobile / internet overuse', 'Gaming addiction', 'Gambling',
    'Poor academic performance', 'Poor work performance', 'Inattention', 'Hyperactivity', 'Impulsivity',
    'Learning difficulties', 'Delayed milestones', 'Bed wetting', 'Stammering', 'Temper tantrums',
    'Exam stress', 'Work stress', 'Relationship problems', 'Marital discord', 'Grief / bereavement',
    'Trauma flashbacks', 'Startle response', 'Avoidance of reminders', 'Body image concerns',
    'Binge eating', 'Restricting food intake', 'Self-induced vomiting', 'Low self-esteem', 'Loneliness',
    'Decreased sexual desire', 'Erectile difficulty', 'Premature ejaculation', 'Gender identity concerns',
    'Hair pulling', 'Skin picking', 'Nail biting', 'Feeling of unreality', 'Feeling detached from self',
    'Medication side effects', 'Stiffness of body', 'Excessive salivation', 'Follow-up review'
  ],

  durations: [
    '1 day', '2 days', '3 days', '5 days', '1 week', '2 weeks', '3 weeks', '1 month', '2 months',
    '3 months', '6 months', '1 year', '2 years', '5 years', 'Since childhood', 'Few days', 'Few weeks',
    'Few months', 'Many years', 'On and off'
  ],

  hopi: [
    'Patient was apparently well', 'Insidious onset', 'Acute onset', 'Abrupt onset', 'Gradual onset',
    'Continuous course', 'Episodic course', 'Fluctuating course', 'Progressive course',
    'Static course', 'Gradually worsening', 'Gradually improving', 'No clear precipitating factor',
    'Precipitated by stress at work', 'Precipitated by academic stress', 'Precipitated by relationship issues',
    'Precipitated by death of a family member', 'Precipitated by financial stress', 'Following childbirth',
    'Following medical illness', 'Following substance use', 'Symptoms present most of the day, nearly every day',
    'Sleep disturbed', 'Sleep adequate', 'Appetite decreased', 'Appetite adequate', 'Appetite increased',
    'Biological functions normal', 'Socio-occupational functioning impaired', 'Unable to go to work',
    'Unable to attend college', 'Reduced interaction with family', 'Self-care reduced',
    'No suicidal ideation', 'Passive death wishes present', 'Active suicidal ideation present',
    'No history of self-harm', 'No psychotic symptoms', 'No manic symptoms', 'No history of substance use',
    'No history of head injury, seizures or loss of consciousness', 'No organic cause suspected',
    'Took treatment earlier with partial response', 'Took treatment earlier with good response',
    'Stopped medication on own', 'Poor adherence to medication', 'Good adherence to medication',
    'First contact with psychiatry', 'Brought by family members', 'Came on own',
    'Insight present', 'Insight partial', 'Insight absent',
    'Doing better since last visit', 'Symptoms reduced by about 50%', 'Symptoms persist',
    'No side effects reported', 'Complains of sedation', 'Complains of weight gain',
    'Complains of sexual side effects', 'Complains of tremors', 'Complains of restlessness (akathisia)',
    'Mood better', 'Sleep improved', 'Anxiety reduced', 'Doing well, maintaining improvement'
  ],

  pastHistory: [
    'No past psychiatric history', 'Similar episode in the past', 'Past depressive episode', 'Past manic episode',
    'Past suicide attempt', 'Past psychiatric admission', 'Diabetes mellitus', 'Hypertension', 'Hypothyroidism',
    'Hyperthyroidism', 'Epilepsy', 'Migraine', 'Head injury', 'Asthma', 'PCOS', 'Anaemia',
    'No significant medical history', 'No known drug allergies'
  ],
  familyHistory: [
    'No family history of psychiatric illness', 'Family history of depression', 'Family history of bipolar disorder',
    'Family history of schizophrenia', 'Family history of anxiety', 'Family history of suicide',
    'Family history of alcohol use', 'Family history of dementia', 'Family history of epilepsy',
    'Family history of intellectual disability'
  ],
  personalHistory: [
    'Non-smoker', 'No alcohol use', 'Occasional alcohol use', 'Daily alcohol use', 'Alcohol dependence',
    'Tobacco chewing', 'Smoker', 'Cannabis use', 'Opioid use', 'Benzodiazepine use', 'Abstinent since',
    'Premorbid personality: well adjusted', 'Premorbid personality: anxious', 'Premorbid personality: anankastic',
    'Premorbid personality: introverted', 'Married', 'Unmarried', 'Lives with family', 'Lives alone',
    'Student', 'Working professional', 'Homemaker', 'Unemployed'
  ],

  mse: {
    'Appearance & behaviour': ['Well kempt', 'Poorly kempt', 'Cooperative', 'Uncooperative', 'Eye contact maintained',
      'Eye contact poor', 'Rapport established', 'Psychomotor retardation', 'Psychomotor agitation', 'Restless', 'Guarded'],
    'Speech': ['Normal rate & volume', 'Relevant & coherent', 'Reduced output', 'Increased output', 'Pressured', 'Slow', 'Low volume', 'Irrelevant'],
    // Mood is subjective: in the patient's own words (common phrases here, or write your own).
    'Mood': ['"I am feeling low"', '"I am feeling good"', '"I am fine"'],
    'Affect': ['Euthymic', 'Sad', 'Anxious', 'Irritable', 'Elated', 'Fearful', 'Angry',
      'Reactive', 'Restricted', 'Blunted', 'Flat', 'Labile', 'Euphoric'],
    'Thought': ['No formal thought disorder', 'Ideas of hopelessness', 'Ideas of worthlessness', 'Ideas of guilt',
      'Death wishes', 'Suicidal ideation', 'Obsessions', 'Preoccupations', 'Delusion of persecution',
      'Delusion of reference', 'Delusion of grandiosity', 'Delusion of infidelity', 'Flight of ideas', 'Loosening of association'],
    'Perception': ['No perceptual abnormality', 'Auditory hallucinations', 'Visual hallucinations', 'Second person AH', 'Third person AH', 'Commenting voices'],
    'Cognition': ['Conscious & oriented', 'Attention intact', 'Concentration intact', 'Memory intact', 'Attention impaired', 'Memory impaired'],
    'Insight': ['Insight present (Grade 5-6)', 'Partial insight (Grade 3-4)', 'Poor insight (Grade 1-2)'],
    'Judgement': ['Judgement intact', 'Judgement impaired'],
    'Risk': ['No risk to self', 'Low suicide risk', 'Moderate suicide risk', 'High suicide risk', 'Risk to others']
  },

  diagnoses: [
    'F32.0 Mild depressive episode', 'F32.1 Moderate depressive episode', 'F32.2 Severe depressive episode without psychotic symptoms',
    'F32.3 Severe depressive episode with psychotic symptoms', 'F33 Recurrent depressive disorder', 'F34.1 Dysthymia',
    'F31 Bipolar affective disorder', 'F31.1 BPAD, current episode manic without psychotic symptoms',
    'F31.2 BPAD, current episode manic with psychotic symptoms', 'F31.3 BPAD, current episode mild/moderate depression',
    'F31.7 BPAD, currently in remission', 'F30 Manic episode', 'F41.0 Panic disorder', 'F41.1 Generalised anxiety disorder',
    'F41.2 Mixed anxiety and depressive disorder', 'F40.0 Agoraphobia', 'F40.1 Social phobia', 'F40.2 Specific phobia',
    'F42 Obsessive-compulsive disorder', 'F43.0 Acute stress reaction', 'F43.1 Post-traumatic stress disorder',
    'F43.2 Adjustment disorder', 'F44 Dissociative (conversion) disorder', 'F45 Somatoform disorder',
    'F45.4 Persistent somatoform pain disorder', 'F48.0 Neurasthenia', 'F20 Schizophrenia', 'F20.0 Paranoid schizophrenia',
    'F22 Persistent delusional disorder', 'F23 Acute and transient psychotic disorder', 'F25 Schizoaffective disorder',
    'F10.2 Alcohol dependence syndrome', 'F10.3 Alcohol withdrawal state', 'F17.2 Tobacco dependence syndrome',
    'F12.2 Cannabis dependence syndrome', 'F11.2 Opioid dependence syndrome', 'F13.2 Sedative-hypnotic dependence',
    'F51.0 Non-organic insomnia', 'F50.0 Anorexia nervosa', 'F50.2 Bulimia nervosa', 'F63.0 Pathological gambling',
    'F90.0 ADHD', 'F84.0 Autism spectrum disorder', 'F70 Mild intellectual disability', 'F81 Specific learning disorder',
    'F95 Tic disorder', 'F98.0 Enuresis', 'F60.3 Emotionally unstable personality disorder', 'F60.5 Anankastic personality disorder',
    'F00 Dementia in Alzheimer\'s disease', 'F01 Vascular dementia', 'F05 Delirium', 'F06 Organic mental disorder',
    'F52 Sexual dysfunction', 'F53 Postpartum mental disorder', 'F38 Other mood disorder', 'Z63 Family / relationship problems'
  ],

  // Generic, [strengths], form. Shown as "Generic strength form" suggestions.
  meds: [
    ['Escitalopram', ['5 mg', '10 mg', '15 mg', '20 mg'], 'Tab'], ['Sertraline', ['25 mg', '50 mg', '100 mg'], 'Tab'],
    ['Fluoxetine', ['10 mg', '20 mg', '40 mg'], 'Cap'], ['Paroxetine', ['12.5 mg CR', '25 mg CR', '37.5 mg CR'], 'Tab'],
    ['Fluvoxamine', ['50 mg', '100 mg'], 'Tab'], ['Vortioxetine', ['5 mg', '10 mg', '20 mg'], 'Tab'],
    ['Desvenlafaxine', ['25 mg', '50 mg', '100 mg'], 'Tab'], ['Venlafaxine', ['37.5 mg', '75 mg', '150 mg'], 'Tab'],
    ['Duloxetine', ['20 mg', '30 mg', '60 mg'], 'Cap'], ['Mirtazapine', ['7.5 mg', '15 mg', '30 mg'], 'Tab'],
    ['Bupropion', ['150 mg SR', '150 mg XL', '300 mg XL'], 'Tab'], ['Trazodone', ['25 mg', '50 mg', '100 mg'], 'Tab'],
    ['Agomelatine', ['25 mg'], 'Tab'], ['Amitriptyline', ['10 mg', '25 mg', '75 mg'], 'Tab'],
    ['Nortriptyline', ['10 mg', '25 mg'], 'Tab'], ['Imipramine', ['25 mg', '75 mg'], 'Tab'], ['Clomipramine', ['25 mg', '50 mg', '75 mg SR'], 'Cap'],
    ['Olanzapine', ['2.5 mg', '5 mg', '7.5 mg', '10 mg', '15 mg', '20 mg'], 'Tab'], ['Risperidone', ['0.5 mg', '1 mg', '2 mg', '3 mg', '4 mg'], 'Tab'],
    ['Quetiapine', ['25 mg', '50 mg', '100 mg', '200 mg', '300 mg', '50 mg SR', '200 mg SR'], 'Tab'],
    ['Aripiprazole', ['2 mg', '5 mg', '10 mg', '15 mg', '20 mg', '30 mg'], 'Tab'], ['Amisulpride', ['50 mg', '100 mg', '200 mg', '400 mg'], 'Tab'],
    ['Haloperidol', ['0.25 mg', '1.5 mg', '5 mg', '10 mg'], 'Tab'], ['Clozapine', ['25 mg', '50 mg', '100 mg'], 'Tab'],
    ['Lurasidone', ['20 mg', '40 mg', '80 mg'], 'Tab'], ['Brexpiprazole', ['0.5 mg', '1 mg', '2 mg'], 'Tab'],
    ['Cariprazine', ['1.5 mg', '3 mg', '4.5 mg'], 'Cap'], ['Paliperidone', ['3 mg', '6 mg', '9 mg'], 'Tab'],
    ['Ziprasidone', ['20 mg', '40 mg'], 'Cap'], ['Trifluoperazine', ['5 mg'], 'Tab'], ['Chlorpromazine', ['25 mg', '50 mg', '100 mg'], 'Tab'],
    ['Lithium carbonate', ['300 mg', '400 mg SR', '450 mg SR'], 'Tab'], ['Sodium valproate', ['200 mg', '300 mg CR', '500 mg CR'], 'Tab'],
    ['Divalproex sodium', ['250 mg ER', '500 mg ER', '750 mg ER'], 'Tab'], ['Lamotrigine', ['25 mg', '50 mg', '100 mg'], 'Tab'],
    ['Carbamazepine', ['200 mg', '200 mg CR', '400 mg CR'], 'Tab'], ['Oxcarbazepine', ['150 mg', '300 mg', '600 mg'], 'Tab'],
    ['Topiramate', ['25 mg', '50 mg'], 'Tab'], ['Clonazepam', ['0.25 mg', '0.5 mg', '1 mg', '2 mg'], 'Tab'],
    ['Lorazepam', ['1 mg', '2 mg'], 'Tab'], ['Alprazolam', ['0.25 mg', '0.5 mg', '1 mg'], 'Tab'], ['Diazepam', ['2 mg', '5 mg', '10 mg'], 'Tab'],
    ['Chlordiazepoxide', ['10 mg', '25 mg'], 'Tab'], ['Etizolam', ['0.25 mg', '0.5 mg'], 'Tab'], ['Clobazam', ['5 mg', '10 mg'], 'Tab'],
    ['Zolpidem', ['5 mg', '10 mg'], 'Tab'], ['Melatonin', ['3 mg', '5 mg'], 'Tab'], ['Propranolol', ['10 mg', '20 mg', '40 mg'], 'Tab'],
    ['Trihexyphenidyl', ['2 mg'], 'Tab'], ['Hydroxyzine', ['10 mg', '25 mg'], 'Tab'], ['Buspirone', ['5 mg', '10 mg'], 'Tab'],
    ['Pregabalin', ['50 mg', '75 mg', '150 mg'], 'Cap'], ['Gabapentin', ['100 mg', '300 mg'], 'Tab'],
    ['Methylphenidate', ['5 mg', '10 mg', '18 mg ER', '27 mg ER', '36 mg ER'], 'Tab'], ['Atomoxetine', ['10 mg', '18 mg', '25 mg', '40 mg'], 'Cap'],
    ['Modafinil', ['100 mg', '200 mg'], 'Tab'], ['Donepezil', ['5 mg', '10 mg'], 'Tab'], ['Memantine', ['5 mg', '10 mg'], 'Tab'],
    ['Naltrexone', ['50 mg'], 'Tab'], ['Acamprosate', ['333 mg'], 'Tab'], ['Disulfiram', ['250 mg'], 'Tab'], ['Baclofen', ['10 mg', '20 mg'], 'Tab'],
    ['Buprenorphine + Naloxone', ['2 mg/0.5 mg', '8 mg/2 mg'], 'Tab SL'], ['Nicotine gum', ['2 mg', '4 mg'], 'Gum'],
    ['Thiamine', ['100 mg'], 'Tab'], ['Vitamin B complex', [''], 'Tab'], ['Methylcobalamin', ['1500 mcg'], 'Tab'],
    ['Vitamin D3', ['60000 IU'], 'Cap'], ['Omega-3 fatty acids', ['1000 mg'], 'Cap'], ['Pantoprazole', ['40 mg'], 'Tab'],
    ['Flupentixol + Melitracen', ['0.5 mg/10 mg'], 'Tab'], ['Fluphenazine decanoate', ['25 mg/ml'], 'Inj'],
    ['Haloperidol decanoate', ['50 mg/ml'], 'Inj'], ['Paliperidone palmitate', ['75 mg', '100 mg', '150 mg'], 'Inj']
  ],

  frequencies: ['1-0-0', '0-0-1', '1-0-1', '0-1-0', '1-1-1', '½-0-0', '0-0-½', '½-0-½', '1-0-½', 'SOS', 'Weekly'],
  timings: ['After food', 'Before food', 'At bedtime', 'Morning', 'Empty stomach', 'With milk'],
  instructions: [
    'Do not stop suddenly', 'Increase to 1 tab after 1 week', 'Take regularly even if feeling better',
    'May cause drowsiness – avoid driving', 'Taper and stop as advised', 'Only if unable to sleep', 'Only during panic attack'
  ],

  investigations: [
    'CBC', 'Thyroid profile (T3, T4, TSH)', 'TSH', 'Vitamin B12', 'Vitamin D (25-OH)', 'LFT', 'KFT / RFT', 'Lipid profile',
    'Fasting blood sugar', 'HbA1c', 'Serum electrolytes', 'Serum lithium level', 'Serum valproate level', 'Serum prolactin',
    'ECG', 'EEG', 'MRI brain', 'CT head', 'Urine drug screen', 'Serum ferritin', 'Serum calcium', 'Weight & BMI monitoring'
  ],

  // Advice shown as tap-to-add groups; everything is also searchable by typing.
  adviceGroups: {
    'Therapy & counselling': [
      'Psychoeducation given', 'Psychoeducation given to family', 'Supportive psychotherapy',
      'Cognitive Behavioural Therapy (CBT)', 'Dialectical Behaviour Therapy (DBT)', 'Motivational Enhancement Therapy (MET)',
      'Motivational interviewing', 'Exposure and Response Prevention (ERP)', 'Interpersonal Therapy (IPT)',
      'Acceptance and Commitment Therapy (ACT)', 'Mindfulness-based therapy', 'Behaviour therapy',
      'Relaxation training – Jacobson\'s progressive muscle relaxation (JPMR)', 'Sleep hygiene education',
      'Trauma-focused therapy (TF-CBT / EMDR)', 'Grief counselling', 'Family therapy', 'Couple / marital therapy',
      'Relapse prevention counselling', 'Anger management', 'Social skills training', 'Parent management training',
      'Habit reversal training', 'Problem-solving therapy'
    ],
    'Psychological assessment': [
      'Personality assessment – Rorschach inkblot test', 'Personality assessment – Thematic Apperception Test (TAT)',
      'Personality assessment – MMPI', 'Personality assessment – 16PF', 'Sentence completion test', 'Draw-a-person test',
      'IQ assessment – adult (WAIS / Bhatia\'s Battery)', 'IQ assessment – child (WISC / MISIC / Binet-Kamat)',
      'Social maturity assessment (VSMS)', 'Specific learning disability (SLD) assessment',
      'ADHD assessment (Conners / Vanderbilt)', 'Autism assessment (ISAA / CARS)', 'Neuropsychological assessment',
      'Cognitive screening (MMSE / MoCA)', 'Depression rating (HAM-D / PHQ-9)', 'Anxiety rating (HAM-A / GAD-7)',
      'OCD severity (Y-BOCS)', 'Mania rating (YMRS)', 'Psychosis rating (PANSS / BPRS)', 'Alcohol use screening (AUDIT)'
    ],
    'Referral': [
      'Refer to clinical psychologist', 'Refer to psychologist for counselling', 'Refer to psychiatric social worker',
      'Refer to de-addiction centre', 'Refer to neurologist', 'Refer to physician for medical evaluation',
      'Refer to endocrinologist', 'Refer to gynaecologist', 'Refer to special educator / remedial teaching',
      'Refer to occupational therapist', 'Refer to speech therapist', 'Inpatient admission advised',
      'Come to emergency if symptoms worsen'
    ]
  },

  advice: [
    'Take medicines regularly as prescribed', 'Do not stop or change medicines without consulting',
    'Avoid alcohol and recreational drugs', 'Maintain regular sleep schedule', 'Limit screen time before bed',
    'Daily physical activity / walk for 30 minutes', 'Practice relaxation / deep breathing exercises',
    'Avoid caffeine in the evening', 'Maintain a mood / sleep diary', 'Psychotherapy / counselling sessions advised',
    'Family to supervise medication', 'Keep medicines away from patient\'s reach', 'Seek emergency help if suicidal thoughts increase',
    'Tele-MANAS helpline: 14416', 'Avoid driving if drowsy', 'Healthy balanced diet', 'Stay socially connected'
  ]
};

// "General advice" group = the plain advice list; all groups are searchable when typing.
window.PSYCH.adviceGroups['General advice'] = window.PSYCH.advice;
window.PSYCH.advice = Object.values(window.PSYCH.adviceGroups).flat();
